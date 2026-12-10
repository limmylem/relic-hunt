import { and, eq, inArray, lte, ne } from 'drizzle-orm';
import type { AppCtx } from '../../context';
import { seasons } from '../../db/schema';
import { clock } from '../../lib/clock';
import { systemTx } from '../../lib/http';
import { expiredOrderIds, cancelOrder, decayNpcDrift } from '../market/service';
import { completeRitualIfDue } from '../ritual/service';
import { closeTrade, expiredTradeIds } from '../trades/service';
import { worldTick } from '../world/tick';
import { currentSeason } from './service';

/**
 * Minutely season tick: time-based status transitions, ritual completion,
 * expiry of orders and trades, and the world tick (clues, events, anti-stall).
 * Every step is idempotent so running it twice is harmless.
 */
export async function seasonTick(ctx: AppCtx): Promise<void> {
  const now = clock.now();
  await systemTx(ctx, async (tx, after) => {
    const toReg = await tx
      .update(seasons)
      .set({ status: 'registration' })
      .where(and(eq(seasons.status, 'scheduled'), lte(seasons.registrationAt, now)))
      .returning();
    const toLive = await tx
      .update(seasons)
      .set({ status: 'live', liveAt: now })
      .where(
        and(inArray(seasons.status, ['scheduled', 'registration']), lte(seasons.startsAt, now)),
      )
      .returning();
    if (toLive.length > 0) {
      // Older ended seasons become read-only archives once a new one is live.
      await tx
        .update(seasons)
        .set({ status: 'archived' })
        .where(and(eq(seasons.status, 'ended'), ne(seasons.id, toLive[0]!.id)));
    }
    if (toReg.length + toLive.length > 0) after(() => ctx.hub.broadcast({ type: 'season' }));
  });

  const season = await currentSeason(ctx.db);
  if (!season) return;
  if (season.status === 'ritual') {
    const res = await systemTx(ctx, (tx) => completeRitualIfDue(tx, season.id, now));
    if (res.completed) {
      ctx.hub.broadcast({ type: 'season' });
      ctx.hub.broadcast({ type: 'milestone' });
      return;
    }
  }
  if (season.status !== 'live' && season.status !== 'ritual') return;

  for (const id of await expiredOrderIds(ctx.db, season.id, now)) {
    await systemTx(ctx, (tx) => cancelOrder(tx, season, null, id, now, 'expired')).catch((err) =>
      ctx.log.warn({ err }, 'order expiry'),
    );
  }
  for (const id of await expiredTradeIds(ctx.db, season.id, now)) {
    await systemTx(ctx, (tx) =>
      closeTrade(tx, season, id, now, { playerId: null, status: 'expired' }),
    ).catch((err) => ctx.log.warn({ err }, 'trade expiry'));
  }
  await worldTick(ctx, season, now);
}

/** Hourly economy upkeep. */
export async function economyTick(ctx: AppCtx): Promise<void> {
  const season = await currentSeason(ctx.db);
  if (!season || (season.status !== 'live' && season.status !== 'ritual')) return;
  await systemTx(ctx, (tx) => decayNpcDrift(tx, season, clock.now()));
}
