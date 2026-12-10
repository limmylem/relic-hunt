/* eslint-disable @typescript-eslint/no-explicit-any -- zod-validated bodies of varying shape */
import type { FastifyInstance } from 'fastify';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { idParams } from '@relic/shared';
import type { AppCtx } from '../../context';
import {
  chatMessages,
  ledgerEntries,
  players,
  reports,
  sessions,
  userSignals,
  users,
} from '../../db/schema';
import { clock } from '../../lib/clock';
import { notFound } from '../../lib/errors';
import { mutate, parse } from '../../lib/http';
import { holder } from '../../ledger/holders';
import { audit, requireAdmin } from './guard';

export function moderationRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.get('/api/admin/reports', async (req) => {
    requireAdmin(req);
    const rows = await ctx.db
      .select({ report: reports, target: users.displayName, message: chatMessages.body })
      .from(reports)
      .leftJoin(users, eq(users.id, reports.targetUserId))
      .leftJoin(chatMessages, eq(chatMessages.id, reports.messageId))
      .where(eq(reports.status, 'open'))
      .orderBy(desc(reports.createdAt))
      .limit(200);
    return {
      reports: rows.map((r) => ({ ...r.report, targetName: r.target, messageBody: r.message })),
    };
  });

  app.post('/api/admin/reports/:id/resolve', async (req) => {
    const admin = requireAdmin(req);
    const { id } = parse(idParams, req.params);
    const { resolution, hideMessage } = parse(
      z.object({ resolution: z.string().min(1).max(500), hideMessage: z.boolean().default(false) }),
      req.body,
    );
    return mutate(ctx, req, async (tx) => {
      const [r] = await tx
        .update(reports)
        .set({
          status: 'resolved',
          resolution,
          resolvedByUserId: admin.id,
          resolvedAt: clock.now(),
        })
        .where(eq(reports.id, id))
        .returning();
      if (!r) throw notFound();
      if (hideMessage && r.messageId)
        await tx.update(chatMessages).set({ hidden: true }).where(eq(chatMessages.id, r.messageId));
      await audit(tx, admin.id, 'report.resolve', id, { resolution, hideMessage });
      return { ok: true };
    });
  });

  app.get('/api/admin/users', async (req) => {
    requireAdmin(req);
    const { q, flagged } = parse(
      z.object({
        q: z.string().max(100).optional(),
        flagged: z.enum(['true', 'false']).optional(),
      }),
      req.query,
    );
    const conds = [];
    if (q)
      conds.push(
        or(
          ilike(users.displayName, `%${q.replace(/[%_\\]/g, '')}%`),
          ilike(users.email, `%${q.replace(/[%_\\]/g, '')}%`),
        ),
      );
    if (flagged === 'true') conds.push(eq(users.flagged, true));
    const rows = await ctx.db
      .select()
      .from(users)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(users.createdAt))
      .limit(100);
    return { users: rows };
  });

  app.get('/api/admin/users/:id', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParams, req.params);
    const [u] = await ctx.db.select().from(users).where(eq(users.id, id));
    if (!u) throw notFound();
    const linked = await ctx.db.execute<{
      user_id: string;
      display_name: string;
      kind: string;
    }>(sql`
      select distinct s2.user_id, u2.display_name, s1.kind from user_signals s1
      join user_signals s2 on s2.kind = s1.kind and s2.value_hash = s1.value_hash and s2.user_id <> s1.user_id
      join users u2 on u2.id = s2.user_id where s1.user_id = ${id}`);
    const ps = await ctx.db.select().from(players).where(eq(players.userId, id));
    return {
      user: u,
      linked: linked.rows,
      players: ps,
      signals: await ctx.db
        .select({ kind: userSignals.kind, lastSeen: userSignals.lastSeen })
        .from(userSignals)
        .where(eq(userSignals.userId, id)),
    };
  });

  const userAction = (
    path: string,
    schema: z.ZodTypeAny,
    apply: (body: Record<string, any>) => Partial<typeof users.$inferInsert>,
    endSessions = false,
  ) =>
    app.post(`/api/admin/users/:id/${path}`, async (req) => {
      const admin = requireAdmin(req);
      const { id } = parse(idParams, req.params);
      const body = parse(schema, req.body ?? {});
      return mutate(ctx, req, async (tx) => {
        const [u] = await tx.update(users).set(apply(body)).where(eq(users.id, id)).returning();
        if (!u) throw notFound();
        if (endSessions) await tx.delete(sessions).where(eq(sessions.userId, id));
        await audit(tx, admin.id, `user.${path}`, id, body);
        return { ok: true };
      });
    });

  userAction(
    'mute',
    z.object({
      minutes: z
        .number()
        .int()
        .min(0)
        .max(60 * 24 * 365),
    }),
    (b) => ({
      mutedUntil: b.minutes === 0 ? null : new Date(clock.now().getTime() + b.minutes * 60_000),
    }),
  );
  userAction(
    'ban',
    z.object({ reason: z.string().max(500).default('') }),
    () => ({ bannedAt: clock.now() }),
    true,
  );
  userAction('unban', z.object({}), () => ({ bannedAt: null }));
  userAction('freeze', z.object({ frozen: z.boolean() }), (b) => ({ tradeFrozen: b.frozen }));
  userAction(
    'flag',
    z.object({ flagged: z.boolean(), reason: z.string().max(200).optional() }),
    (b) => ({ flagged: b.flagged, flagReason: b.flagged ? (b.reason ?? 'admin') : null }),
  );

  /** Ledger lookup for any player (or raw holder string). */
  app.get('/api/admin/ledger', async (req) => {
    requireAdmin(req);
    const q = parse(
      z.object({
        playerId: z.string().uuid().optional(),
        holder: z.string().max(80).optional(),
        instanceId: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(1000).default(200),
      }),
      req.query,
    );
    const conds = [];
    if (q.playerId) conds.push(eq(ledgerEntries.holder, holder.player(q.playerId)));
    if (q.holder) conds.push(eq(ledgerEntries.holder, q.holder));
    if (q.instanceId) conds.push(eq(ledgerEntries.instanceId, q.instanceId));
    if (conds.length === 0) return { entries: [] };
    const rows = await ctx.db
      .select()
      .from(ledgerEntries)
      .where(or(...conds))
      .orderBy(desc(ledgerEntries.id))
      .limit(q.limit);
    // Include the counter-entries of the same transactions for context.
    const txIds = [...new Set(rows.map((r) => r.txId))];
    const counter = txIds.length
      ? await ctx.db.select().from(ledgerEntries).where(inArray(ledgerEntries.txId, txIds))
      : [];
    return { entries: rows, related: counter };
  });
}
