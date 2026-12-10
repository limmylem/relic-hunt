/* eslint-disable @typescript-eslint/no-explicit-any -- zod-validated bodies of varying shape */
import { createRng } from '@relic/engine';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { gameConfig, idParams, itemKeySchema } from '@relic/shared';
import type { AppCtx } from '../../context';
import { alerts, auditLog, clues, seasonMilestones, seasons, worldEvents } from '../../db/schema';
import { clock } from '../../lib/clock';
import { conflict, notFound } from '../../lib/errors';
import { mutate, parse } from '../../lib/http';
import { checkAndPause } from '../integrity/checker';
import { systemMessage } from '../chat/service';
import { finishSeason } from '../ritual/service';
import { createSeason, currentSeason, getSeason, seasonDef } from '../seasons/service';
import { createEvent } from '../world/events';
import { postDiscord } from '../world/discord';
import { audit, requireAdmin } from './guard';
import { metrics } from './metrics';
import { runSimulation } from './simulate';

const createSeasonBody = z.object({
  name: z.string().trim().min(3).max(80).optional(),
  seed: z.string().trim().min(3).max(80).optional(),
  registrationAt: z.coerce.date().optional(),
  startsAt: z.coerce.date(),
  timeMultiplier: z.number().min(1).max(1000).default(1),
  isMini: z.boolean().default(false),
});

export function adminSeasonRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.get('/api/admin/seasons', async (req) => {
    requireAdmin(req);
    const rows = await ctx.db
      .select({
        id: seasons.id,
        number: seasons.number,
        name: seasons.name,
        status: seasons.status,
        startsAt: seasons.startsAt,
        liveAt: seasons.liveAt,
        endedAt: seasons.endedAt,
        timeMultiplier: seasons.timeMultiplier,
        isMini: seasons.isMini,
        pausedReason: seasons.pausedReason,
        antiStallTier: seasons.antiStallTier,
      })
      .from(seasons)
      .orderBy(desc(seasons.number));
    return { seasons: rows };
  });

  app.post('/api/admin/seasons', async (req) => {
    const admin = requireAdmin(req);
    const body = parse(createSeasonBody, req.body);
    return mutate(ctx, req, async (tx, after) => {
      const active = await tx
        .select({ id: seasons.id })
        .from(seasons)
        .where(sql`${seasons.status} in ('scheduled','registration','live','ritual','paused')`);
      if (active.length > 0)
        throw conflict('Another season is scheduled or running. End it first.');
      const s = await createSeason(tx, body);
      await audit(tx, admin.id, 'season.create', s.id, {
        ...body,
        seed: body.seed ? '[set]' : '[random]',
      });
      after(() => ctx.hub.broadcast({ type: 'season' }));
      return { id: s.id, number: s.number, status: s.status };
    });
  });

  app.get('/api/admin/seasons/:id/graph', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParams, req.params);
    const s = await getSeason(ctx.db, id);
    const { def } = seasonDef(s);
    return { definition: def, difficulty: s.difficulty };
  });

  const setStatus = (
    path: string,
    fn: (
      s: typeof seasons.$inferSelect,
      body: Record<string, any>,
    ) => Partial<typeof seasons.$inferInsert>,
    schema: z.ZodTypeAny = z.object({}),
  ) =>
    app.post(`/api/admin/seasons/:id/${path}`, async (req) => {
      const admin = requireAdmin(req);
      const { id } = parse(idParams, req.params);
      const body = parse(schema, req.body ?? {});
      return mutate(ctx, req, async (tx, after) => {
        const [s] = await tx.select().from(seasons).where(eq(seasons.id, id)).for('update');
        if (!s) throw notFound();
        await tx.update(seasons).set(fn(s, body)).where(eq(seasons.id, id));
        await audit(tx, admin.id, `season.${path}`, id, body);
        after(() => ctx.hub.broadcast({ type: 'season' }));
        return { ok: true };
      });
    });

  setStatus(
    'pause',
    (s, b) => {
      if (!['live', 'ritual', 'registration'].includes(s.status))
        throw conflict('Season is not running');
      return { status: 'paused', statusBeforePause: s.status, pausedReason: b.reason };
    },
    z.object({ reason: z.string().min(1).max(300) }),
  );

  setStatus('resume', (s) => {
    if (s.status !== 'paused') throw conflict('Season is not paused');
    return { status: s.statusBeforePause ?? 'live', pausedReason: null, statusBeforePause: null };
  });

  /** Force-end without a winner (e.g. abandoned test season). */
  app.post('/api/admin/seasons/:id/end', async (req) => {
    const admin = requireAdmin(req);
    const { id } = parse(idParams, req.params);
    return mutate(ctx, req, async (tx, after) => {
      const [s] = await tx.select().from(seasons).where(eq(seasons.id, id)).for('update');
      if (!s) throw notFound();
      if (s.status === 'ended' || s.status === 'archived') throw conflict('Already ended');
      await finishSeason(tx, s, clock.now(), { winner: null, contributors: [] });
      await audit(tx, admin.id, 'season.end', id);
      after(() => ctx.hub.broadcast({ type: 'season' }));
      return { ok: true };
    });
  });

  app.post('/api/admin/seasons/:id/invariants', async (req) => {
    const admin = requireAdmin(req);
    const { id } = parse(idParams, req.params);
    const res = await checkAndPause(ctx, id);
    await audit(ctx.db, admin.id, 'season.invariants', id, { ok: res.ok });
    return res;
  });

  app.post('/api/admin/announce', async (req) => {
    const admin = requireAdmin(req);
    const { body } = parse(z.object({ body: z.string().trim().min(1).max(500) }), req.body);
    const season = await currentSeason(ctx.db);
    return mutate(ctx, req, async (tx, after) => {
      if (season)
        await tx
          .insert(seasonMilestones)
          .values({ seasonId: season.id, kind: 'announcement', title: body });
      const msg = await systemMessage(tx, 'global', season?.id ?? null, body);
      await audit(tx, admin.id, 'announce', null, { body });
      after(() => {
        ctx.hub.broadcast({ type: 'chat', data: msg });
        ctx.hub.broadcast({ type: 'feed' });
        void postDiscord(ctx.env, ctx.log, `📣 ${body}`);
      });
      return { ok: true };
    });
  });

  // ---------------------------------------------------------------- clues + events

  app.get('/api/admin/clues', async (req) => {
    requireAdmin(req);
    const season = await currentSeason(ctx.db);
    if (!season) return { clues: [] };
    return {
      clues: await ctx.db
        .select()
        .from(clues)
        .where(and(eq(clues.seasonId, season.id), isNull(clues.playerId)))
        .orderBy(desc(clues.publishAt)),
    };
  });

  app.post('/api/admin/clues', async (req) => {
    const admin = requireAdmin(req);
    const body = parse(
      z.object({
        title: z.string().min(1).max(120),
        body: z.string().min(1).max(1000),
        revealsRecipe: itemKeySchema.optional(),
        publishAt: z.coerce.date(),
      }),
      req.body,
    );
    const season = await currentSeason(ctx.db);
    if (!season) throw conflict('No season');
    if (body.revealsRecipe && !seasonDef(season).idx.recipes.has(body.revealsRecipe))
      throw notFound('Unknown recipe');
    return mutate(ctx, req, async (tx) => {
      const [c] = await tx
        .insert(clues)
        .values({ seasonId: season.id, kind: 'scheduled', ...body })
        .returning();
      await audit(tx, admin.id, 'clue.create', c!.id, { publishAt: body.publishAt });
      return { id: c!.id };
    });
  });

  app.delete('/api/admin/clues/:id', async (req) => {
    const admin = requireAdmin(req);
    const { id } = parse(idParams, req.params);
    return mutate(ctx, req, async (tx) => {
      const res = await tx
        .delete(clues)
        .where(and(eq(clues.id, id), isNull(clues.publishedAt)))
        .returning();
      if (res.length === 0) throw conflict('Only unpublished clues can be deleted');
      await audit(tx, admin.id, 'clue.delete', id);
      return { ok: true };
    });
  });

  app.get('/api/admin/events', async (req) => {
    requireAdmin(req);
    const season = await currentSeason(ctx.db);
    if (!season) return { events: [] };
    return {
      events: await ctx.db
        .select()
        .from(worldEvents)
        .where(eq(worldEvents.seasonId, season.id))
        .orderBy(desc(worldEvents.startsAt)),
    };
  });

  app.post('/api/admin/events', async (req) => {
    const admin = requireAdmin(req);
    const body = parse(
      z.object({
        kind: z.enum(['yield_boost', 'rare_rush', 'demand_surge']),
        startsAt: z.coerce.date().optional(),
      }),
      req.body,
    );
    const season = await currentSeason(ctx.db);
    if (!season) throw conflict('No season');
    return mutate(ctx, req, async (tx) => {
      const ev = await createEvent(
        tx,
        season,
        body.kind,
        createRng(`${season.seed}:admin-event:${clock.now().getTime()}`).next(),
        clock.now(),
        body.startsAt,
      );
      await audit(tx, admin.id, 'event.create', ev.id, body);
      return { id: ev.id, title: ev.title };
    });
  });

  app.delete('/api/admin/events/:id', async (req) => {
    const admin = requireAdmin(req);
    const { id } = parse(idParams, req.params);
    return mutate(ctx, req, async (tx) => {
      await tx.update(worldEvents).set({ endsAt: clock.now() }).where(eq(worldEvents.id, id));
      await audit(tx, admin.id, 'event.end', id);
      return { ok: true };
    });
  });

  // ---------------------------------------------------------------- ops

  app.get('/api/admin/metrics', async (req) => {
    requireAdmin(req);
    return metrics(ctx);
  });

  app.get('/api/admin/audit', async (req) => {
    requireAdmin(req);
    return { entries: await ctx.db.select().from(auditLog).orderBy(desc(auditLog.id)).limit(300) };
  });

  app.get('/api/admin/alerts', async (req) => {
    requireAdmin(req);
    return {
      alerts: await ctx.db.select().from(alerts).orderBy(desc(alerts.createdAt)).limit(100),
    };
  });

  app.post('/api/admin/alerts/:id/ack', async (req) => {
    const admin = requireAdmin(req);
    const { id } = parse(idParams, req.params);
    return mutate(ctx, req, async (tx) => {
      await tx.update(alerts).set({ acknowledged: true }).where(eq(alerts.id, id));
      await audit(tx, admin.id, 'alert.ack', id);
      return { ok: true };
    });
  });

  app.post('/api/admin/simulate', async (req) => {
    requireAdmin(req);
    const body = parse(
      z.object({
        players: z.number().int().min(4).max(200).default(20),
        seed: z.string().max(80).optional(),
        maxDays: z
          .number()
          .int()
          .min(1)
          .max(gameConfig.season.targetBandDays.max * 2)
          .default(30),
      }),
      req.body,
    );
    return runSimulation(body);
  });
}
