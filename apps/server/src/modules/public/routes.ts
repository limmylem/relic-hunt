import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AppCtx } from '../../context';
import {
  achievements,
  cosmetics,
  guilds,
  hallOfFame,
  itemInstances,
  players,
  seasonMilestones,
  seasonResults,
  seasons,
  userCosmetics,
  users,
} from '../../db/schema';
import { clock } from '../../lib/clock';
import { notFound } from '../../lib/errors';
import { parse } from '../../lib/http';
import { activeRitual } from '../ritual/service';
import { currentSeason, publicSeason, seasonDef } from '../seasons/service';
import { trackerData } from '../tracker/service';
import { publicClues } from '../world/clues';
import { visibleEvents } from '../world/events';
import { ogImage } from './og-image';

/** Everything here is public (no login) and safe to cache briefly. */
export function publicRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.get('/api/public/spectate', async (_req, reply) => {
    reply.header('cache-control', 'public, max-age=5');
    const season = await currentSeason(ctx.db);
    if (!season) return { season: null, now: clock.now() };
    const now = clock.now();
    const milestones = await ctx.db
      .select({
        id: seasonMilestones.id,
        kind: seasonMilestones.kind,
        title: seasonMilestones.title,
        itemKey: seasonMilestones.itemKey,
        createdAt: seasonMilestones.createdAt,
      })
      .from(seasonMilestones)
      .where(eq(seasonMilestones.seasonId, season.id))
      .orderBy(desc(seasonMilestones.createdAt))
      .limit(30);
    const [result] = await ctx.db
      .select()
      .from(seasonResults)
      .where(eq(seasonResults.seasonId, season.id));
    return {
      season: publicSeason(season),
      ritual: await activeRitual(ctx.db, season.id),
      tracker: await trackerData(ctx.db, season.id),
      clues: (await publicClues(ctx.db, season.id)).slice(0, 20),
      events: await visibleEvents(ctx.db, season.id, now, false, season.timeMultiplier),
      milestones,
      result: result ?? null,
      players: (
        await ctx.db
          .select({ n: sql<number>`count(*)::int` })
          .from(players)
          .where(eq(players.seasonId, season.id))
      )[0]!.n,
      now,
    };
  });

  app.get('/api/public/hall-of-fame', async () => {
    const results = await ctx.db
      .select({ result: seasonResults, number: seasons.number, name: seasons.name })
      .from(seasonResults)
      .innerJoin(seasons, eq(seasons.id, seasonResults.seasonId))
      .orderBy(desc(seasons.number));
    const entries = await ctx.db.select().from(hallOfFame).orderBy(asc(hallOfFame.createdAt));
    return {
      seasons: results.map((r) => ({
        number: r.number,
        name: r.name,
        relicName: r.result.relicName,
        winnerName: r.result.winnerName,
        winnerGuildName: r.result.winnerGuildName,
        endedAt: r.result.endedAt,
        durationMs: r.result.durationMs,
        entries: entries
          .filter((e) => e.seasonId === r.result.seasonId)
          .map((e) => ({
            name: e.displayName,
            kind: e.kind,
            role: e.role,
            guildName: e.guildName,
          })),
      })),
    };
  });

  app.get('/api/public/seasons/:number/recap', async (req) => {
    const { number } = parse(z.object({ number: z.coerce.number().int().positive() }), req.params);
    const [season] = await ctx.db.select().from(seasons).where(eq(seasons.number, number));
    if (!season) throw notFound('Season not found');
    const [result] = await ctx.db
      .select()
      .from(seasonResults)
      .where(eq(seasonResults.seasonId, season.id));
    const timeline = await ctx.db
      .select()
      .from(seasonMilestones)
      .where(eq(seasonMilestones.seasonId, season.id))
      .orderBy(asc(seasonMilestones.createdAt))
      .limit(500);
    const ended = season.status === 'ended' || season.status === 'archived';
    const { def } = seasonDef(season);
    const bigTrades = await ctx.db.execute<{
      id: string;
      from_name: string;
      to_name: string;
      lines: number;
      components: number;
      closed_at: Date;
    }>(sql`
      select t.id, uf.display_name as from_name, ut.display_name as to_name, count(ti.id)::int as lines,
             count(ti.instance_id)::int as components, t.closed_at
      from trades t join trade_items ti on ti.trade_id = t.id
      join players pf on pf.id = t.from_player_id join users uf on uf.id = pf.user_id
      join players pt on pt.id = t.to_player_id join users ut on ut.id = pt.user_id
      where t.season_id = ${season.id} and t.status = 'completed'
      group by t.id, uf.display_name, ut.display_name, t.closed_at
      order by count(ti.instance_id) desc, count(ti.id) desc limit 5`);
    return {
      season: publicSeason(season),
      result: result ?? null,
      timeline: timeline.map((m) => ({ kind: m.kind, title: m.title, createdAt: m.createdAt })),
      bigTrades: bigTrades.rows,
      // Once a season is over, the full recipe graph is published for the curious.
      graph: ended ? { items: def.items, recipes: def.recipes, difficulty: def.difficulty } : null,
    };
  });

  app.get('/api/public/players/:name', async (req) => {
    const { name } = parse(z.object({ name: z.string().min(1).max(40) }), req.params);
    const [u] = await ctx.db
      .select()
      .from(users)
      .where(sql`lower(${users.displayName}) = lower(${name}) and ${users.deletedAt} is null`);
    if (!u) throw notFound('Player not found');
    const cos = await ctx.db
      .select({
        id: cosmetics.id,
        name: cosmetics.name,
        kind: cosmetics.kind,
        description: cosmetics.description,
        oneOfOne: cosmetics.oneOfOne,
        equipped: userCosmetics.equipped,
      })
      .from(userCosmetics)
      .innerJoin(cosmetics, eq(cosmetics.id, userCosmetics.cosmeticId))
      .where(eq(userCosmetics.userId, u.id));
    const ach = await ctx.db.select().from(achievements).where(eq(achievements.userId, u.id));
    const season = await currentSeason(ctx.db);
    let current = null;
    if (season) {
      const [p] = await ctx.db
        .select({ player: players, guildName: guilds.name, guildTag: guilds.tag })
        .from(players)
        .leftJoin(guilds, eq(guilds.id, players.guildId))
        .where(and(eq(players.userId, u.id), eq(players.seasonId, season.id)));
      if (p) {
        const [{ crafted } = { crafted: 0 }] = await ctx.db
          .select({ crafted: sql<number>`count(*)::int` })
          .from(itemInstances)
          .where(
            and(
              eq(itemInstances.seasonId, season.id),
              eq(itemInstances.craftedByPlayerId, p.player.id),
            ),
          );
        current = {
          role: p.player.role,
          guildName: p.guildName,
          guildTag: p.guildTag,
          actionsCompleted: p.player.actionsCompleted,
          componentsCrafted: crafted,
          joinedAt: p.player.joinedAt,
        };
      }
    }
    const hof = await ctx.db.select().from(hallOfFame).where(eq(hallOfFame.userId, u.id));
    return {
      name: u.displayName,
      bio: u.bio,
      createdAt: u.createdAt,
      cosmetics: cos,
      achievements: ach.map((a) => a.key),
      current,
      hallOfFame: hof.map((h) => ({ kind: h.kind, seasonId: h.seasonId, role: h.role })),
    };
  });

  /** Share images for milestones and the season (SVG; see og-image.ts). */
  app.get('/api/public/og/:kind', async (req, reply) => {
    const { kind } = parse(
      z.object({ kind: z.string().regex(/^[a-z0-9-]+\.(svg|png)$/) }),
      req.params,
    );
    const { id } = parse(z.object({ id: z.string().uuid().optional() }), req.query);
    const img = await ogImage(
      ctx,
      kind.replace(/\.(svg|png)$/, ''),
      id ?? null,
      kind.endsWith('.png') ? 'png' : 'svg',
    );
    reply.header('cache-control', 'public, max-age=300').type(img.type);
    return reply.send(img.body);
  });
}
