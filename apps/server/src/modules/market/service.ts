import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import {
  applyNpcFlow,
  matchOrder,
  marketFee,
  npcQuote,
  decayDrift,
  type BookOrder,
} from '@relic/engine';
import { gameConfig, GOLD, type OrderBody } from '@relic/shared';
import type { DbOrTx, Tx } from '../../db/tx';
import { marketFills, marketOrders, npcState, players } from '../../db/schema';
import { holder } from '../../ledger/holders';
import { ledgerCtx, moveStack, usedCapacity, type LedgerCtx } from '../../ledger/ledger';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import type { AuthedUser } from '../../lib/http';
import type { PlayerCtx } from '../players/context';
import type { SeasonRow } from '../seasons/service';
import { seasonDef } from '../seasons/service';
import { npcDemand } from '../world/modifiers';

type OrderRow = typeof marketOrders.$inferSelect;
const m = gameConfig.economy.market;

export function feeRateFor(role: string): number {
  return role === 'trader' ? m.traderFeeRate : m.feeRate;
}

export function assertMarketAccess(user: AuthedUser, now: Date): void {
  if (user.tradeFrozen) throw forbidden('Trading is frozen on your account');
  const ageH = (now.getTime() - user.createdAt.getTime()) / 3_600_000;
  if (ageH < m.minAccountAgeHours)
    throw forbidden(`Accounts must be ${m.minAccountAgeHours}h old to use the market`);
}

function assertTradable(pc: PlayerCtx, itemKey: string): void {
  const item = pc.idx.items.get(itemKey);
  if (!item || !item.stackable || itemKey === GOLD)
    throw badRequest('That item cannot be traded on the market');
}

/** Settle one fill: items to the buyer, Gold (minus burned fee) to the seller. */
async function settleFill(
  tx: Tx,
  lctx: LedgerCtx,
  f: {
    itemKey: string;
    qty: number;
    price: number;
    buyerId: string;
    sellerId: string;
    sellerRole: string;
    itemFrom: string;
    goldFrom: string;
  },
): Promise<number> {
  const gross = f.qty * f.price;
  const fee = marketFee(gross, feeRateFor(f.sellerRole));
  await moveStack(tx, lctx, {
    from: f.itemFrom,
    to: holder.player(f.buyerId),
    item: f.itemKey,
    qty: f.qty,
  });
  if (gross - fee > 0)
    await moveStack(tx, lctx, {
      from: f.goldFrom,
      to: holder.player(f.sellerId),
      item: GOLD,
      qty: gross - fee,
    });
  if (fee > 0)
    await moveStack(tx, lctx, { from: f.goldFrom, to: holder.burn, item: GOLD, qty: fee });
  return fee;
}

export async function placeOrder(tx: Tx, pc: PlayerCtx, body: OrderBody, now: Date) {
  assertTradable(pc, body.itemKey);
  if (body.price < m.minPrice || body.price > m.maxPrice) throw badRequest('Price out of range');
  if (body.qty > m.maxQty) throw badRequest('Quantity too large');
  const me = holder.player(pc.player.id);
  const [{ n } = { n: 0 }] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(marketOrders)
    .where(and(eq(marketOrders.playerId, pc.player.id), eq(marketOrders.status, 'open')));
  if (n >= m.maxOpenOrders) throw conflict(`You can have at most ${m.maxOpenOrders} open orders`);
  if (body.side === 'buy') {
    const used = await usedCapacity(tx, pc.season.id, me);
    if (used + body.qty > pc.player.capacity)
      throw conflict('Not enough inventory space for that order');
  }

  const [order] = await tx
    .insert(marketOrders)
    .values({
      seasonId: pc.season.id,
      playerId: pc.player.id,
      itemKey: body.itemKey,
      side: body.side,
      price: body.price,
      qty: body.qty,
      remaining: body.qty,
      createdAt: now,
      expiresAt: new Date(now.getTime() + m.orderExpiryDays * 86_400_000),
    })
    .returning();
  const escrow = holder.orderEscrow(order!.id);
  const lctx = ledgerCtx(pc.season.id, 'market', now, pc.season.timeMultiplier, {
    type: 'order',
    id: order!.id,
  });
  if (body.side === 'sell')
    await moveStack(tx, lctx, { from: me, to: escrow, item: body.itemKey, qty: body.qty });
  else await moveStack(tx, lctx, { from: me, to: escrow, item: GOLD, qty: body.qty * body.price });

  // Lock crossing resting orders on the other side, best price first.
  const makerSide = body.side === 'buy' ? 'sell' : 'buy';
  const resting = await tx
    .select()
    .from(marketOrders)
    .where(
      and(
        eq(marketOrders.seasonId, pc.season.id),
        eq(marketOrders.itemKey, body.itemKey),
        eq(marketOrders.side, makerSide),
        eq(marketOrders.status, 'open'),
        body.side === 'buy'
          ? lte(marketOrders.price, body.price)
          : gte(marketOrders.price, body.price),
      ),
    )
    .orderBy(
      body.side === 'buy' ? asc(marketOrders.price) : desc(marketOrders.price),
      asc(marketOrders.createdAt),
    )
    .limit(200)
    .for('update');

  const book: BookOrder[] = resting.map((o) => ({
    id: o.id,
    playerId: o.playerId,
    side: o.side as 'buy' | 'sell',
    price: o.price,
    qty: o.remaining,
    createdAt: o.createdAt,
  }));
  const result = matchOrder(
    { playerId: pc.player.id, side: body.side, price: body.price, qty: body.qty },
    book,
  );
  const byId = new Map(resting.map((o) => [o.id, o]));
  const makerRoles = await rolesOf(
    tx,
    result.fills.map((f) => f.makerPlayerId),
  );

  let filled = 0;
  for (const fill of result.fills) {
    const maker = byId.get(fill.makerOrderId)!;
    const makerEscrow = holder.orderEscrow(maker.id);
    const buyIncoming = body.side === 'buy';
    const fee = await settleFill(tx, lctx, {
      itemKey: body.itemKey,
      qty: fill.qty,
      price: fill.price,
      buyerId: buyIncoming ? pc.player.id : maker.playerId,
      sellerId: buyIncoming ? maker.playerId : pc.player.id,
      sellerRole: buyIncoming ? makerRoles.get(maker.playerId)! : pc.role,
      itemFrom: buyIncoming ? makerEscrow : escrow,
      goldFrom: buyIncoming ? escrow : makerEscrow,
    });
    // An incoming buy at a better price than its limit gets the difference back.
    if (buyIncoming && fill.price < body.price) {
      await moveStack(tx, lctx, {
        from: escrow,
        to: me,
        item: GOLD,
        qty: (body.price - fill.price) * fill.qty,
      });
    }
    const makerRemaining = maker.remaining - fill.qty;
    await tx
      .update(marketOrders)
      .set({ remaining: makerRemaining, status: makerRemaining === 0 ? 'filled' : 'open' })
      .where(eq(marketOrders.id, maker.id));
    await tx.insert(marketFills).values({
      seasonId: pc.season.id,
      itemKey: body.itemKey,
      price: fill.price,
      qty: fill.qty,
      buyerPlayerId: buyIncoming ? pc.player.id : maker.playerId,
      sellerPlayerId: buyIncoming ? maker.playerId : pc.player.id,
      fee,
      createdAt: now,
    });
    filled += fill.qty;
  }

  const remaining = body.qty - filled;
  let status = remaining === 0 ? 'filled' : 'open';
  if (remaining > 0 && body.ioc) {
    await refundEscrow(tx, lctx, order!, remaining);
    status = 'cancelled';
  }
  await tx.update(marketOrders).set({ remaining, status }).where(eq(marketOrders.id, order!.id));
  return {
    orderId: order!.id,
    filled,
    remaining: status === 'open' ? remaining : 0,
    status,
    makers: [...new Set(result.fills.map((f) => f.makerPlayerId))],
  };
}

async function rolesOf(tx: Tx, playerIds: string[]): Promise<Map<string, string>> {
  if (playerIds.length === 0) return new Map();
  const rows = await tx
    .select({ id: players.id, role: players.role })
    .from(players)
    .where(inArray(players.id, [...new Set(playerIds)]));
  return new Map(rows.map((r) => [r.id, r.role]));
}

async function refundEscrow(tx: Tx, lctx: LedgerCtx, order: OrderRow, remaining: number) {
  const escrow = holder.orderEscrow(order.id);
  const to = holder.player(order.playerId);
  if (order.side === 'sell')
    await moveStack(tx, lctx, { from: escrow, to, item: order.itemKey, qty: remaining });
  else await moveStack(tx, lctx, { from: escrow, to, item: GOLD, qty: remaining * order.price });
}

export async function cancelOrder(
  tx: Tx,
  season: SeasonRow,
  playerId: string | null,
  orderId: string,
  now: Date,
  status = 'cancelled',
) {
  const [order] = await tx
    .select()
    .from(marketOrders)
    .where(eq(marketOrders.id, orderId))
    .for('update');
  if (!order || order.seasonId !== season.id) throw notFound('Order not found');
  if (playerId && order.playerId !== playerId) throw forbidden('Not your order');
  if (order.status !== 'open') throw conflict('Order is no longer open');
  const lctx = ledgerCtx(season.id, 'market_cancel', now, season.timeMultiplier, {
    type: 'order',
    id: order.id,
  });
  if (order.remaining > 0) await refundEscrow(tx, lctx, order, order.remaining);
  await tx.update(marketOrders).set({ status, remaining: 0 }).where(eq(marketOrders.id, order.id));
  return order;
}

export async function expiredOrderIds(db: DbOrTx, seasonId: string, now: Date): Promise<string[]> {
  const rows = await db
    .select({ id: marketOrders.id })
    .from(marketOrders)
    .where(
      and(
        eq(marketOrders.seasonId, seasonId),
        eq(marketOrders.status, 'open'),
        lte(marketOrders.expiresAt, now),
      ),
    )
    .limit(500);
  return rows.map((r) => r.id);
}

// ---------------------------------------------------------------- NPC traders

const dayIndex = (season: SeasonRow, now: Date) =>
  season.liveAt
    ? Math.floor(((now.getTime() - season.liveAt.getTime()) * season.timeMultiplier) / 86_400_000)
    : 0;

export async function npcQuoteFor(db: DbOrTx, season: SeasonRow, itemKey: string, now: Date) {
  const { idx } = seasonDef(season);
  const item = idx.items.get(itemKey);
  const [state] = await db
    .select()
    .from(npcState)
    .where(and(eq(npcState.seasonId, season.id), eq(npcState.itemKey, itemKey)));
  if (!item || !state) return null;
  const demand = await npcDemand(db, season, now, itemKey);
  const q = npcQuote(item.refValue, state.drift, demand, gameConfig);
  const sameDay = state.dayIndex === dayIndex(season, now);
  const vol = gameConfig.economy.npc.dailyVolume;
  return {
    ...q,
    demand,
    /** Units the NPC will still buy from / sell to players today. */
    buyVolumeLeft: vol - (sameDay ? state.boughtToday : 0),
    sellVolumeLeft: vol - (sameDay ? state.soldToday : 0),
  };
}

/**
 * Trade with the NPC. side 'sell' = player sells to the NPC (Gold faucet);
 * side 'buy' = player buys from the NPC (Gold sink).
 */
export async function npcTrade(
  tx: Tx,
  pc: PlayerCtx,
  body: { itemKey: string; side: 'buy' | 'sell'; qty: number; expectedPrice: number },
  now: Date,
) {
  const { season } = pc;
  const [state] = await tx
    .select()
    .from(npcState)
    .where(and(eq(npcState.seasonId, season.id), eq(npcState.itemKey, body.itemKey)))
    .for('update');
  if (!state) throw badRequest('NPC traders do not deal in that item');
  const quote = (await npcQuoteFor(tx, season, body.itemKey, now))!;
  const day = dayIndex(season, now);
  const bought = state.dayIndex === day ? state.boughtToday : 0;
  const sold = state.dayIndex === day ? state.soldToday : 0;
  const me = holder.player(pc.player.id);
  const lctx = ledgerCtx(season.id, 'npc', now, season.timeMultiplier, {
    type: 'npc',
    id: body.itemKey,
  });
  let price: number;
  if (body.side === 'sell') {
    price = quote.buyPrice;
    if (price < body.expectedPrice)
      throw conflict('The NPC price changed. Check the new quote.', { price });
    if (bought + body.qty > gameConfig.economy.npc.dailyVolume)
      throw conflict(
        `The NPC will only buy ${gameConfig.economy.npc.dailyVolume - bought} more today`,
      );
    await moveStack(tx, lctx, { from: me, to: holder.npc, item: body.itemKey, qty: body.qty });
    await moveStack(tx, lctx, { from: holder.npc, to: me, item: GOLD, qty: price * body.qty });
  } else {
    price = quote.sellPrice;
    if (price > body.expectedPrice)
      throw conflict('The NPC price changed. Check the new quote.', { price });
    if (sold + body.qty > gameConfig.economy.npc.dailyVolume)
      throw conflict(
        `The NPC will only sell ${gameConfig.economy.npc.dailyVolume - sold} more today`,
      );
    const used = await usedCapacity(tx, season.id, me);
    if (used + body.qty > pc.player.capacity) throw conflict('Not enough inventory space');
    await moveStack(tx, lctx, { from: me, to: holder.npc, item: GOLD, qty: price * body.qty });
    await moveStack(tx, lctx, { from: holder.npc, to: me, item: body.itemKey, qty: body.qty });
  }
  await tx
    .update(npcState)
    .set({
      drift: applyNpcFlow(state.drift, body.qty, body.side === 'sell', gameConfig),
      dayIndex: day,
      boughtToday: bought + (body.side === 'sell' ? body.qty : 0),
      soldToday: sold + (body.side === 'buy' ? body.qty : 0),
      updatedAt: now,
    })
    .where(and(eq(npcState.seasonId, season.id), eq(npcState.itemKey, body.itemKey)));
  await tx.insert(marketFills).values({
    seasonId: season.id,
    itemKey: body.itemKey,
    price,
    qty: body.qty,
    buyerPlayerId: body.side === 'buy' ? pc.player.id : null,
    sellerPlayerId: body.side === 'sell' ? pc.player.id : null,
    npc: true,
    createdAt: now,
  });
  return { price, qty: body.qty, total: price * body.qty };
}

/** Hourly: relax NPC price drift toward reference. */
export async function decayNpcDrift(tx: Tx, season: SeasonRow, now: Date) {
  const rows = await tx
    .select()
    .from(npcState)
    .where(eq(npcState.seasonId, season.id))
    .for('update');
  for (const r of rows) {
    const hours = ((now.getTime() - r.updatedAt.getTime()) * season.timeMultiplier) / 3_600_000;
    if (hours < 1) continue;
    await tx
      .update(npcState)
      .set({ drift: decayDrift(r.drift, hours, gameConfig), updatedAt: now })
      .where(and(eq(npcState.seasonId, season.id), eq(npcState.itemKey, r.itemKey)));
  }
}

// ---------------------------------------------------------------- views

export async function bookView(db: DbOrTx, seasonId: string, itemKey: string) {
  const levels = async (side: 'buy' | 'sell') =>
    db
      .select({
        price: marketOrders.price,
        qty: sql<number>`sum(${marketOrders.remaining})::int`,
        orders: sql<number>`count(*)::int`,
      })
      .from(marketOrders)
      .where(
        and(
          eq(marketOrders.seasonId, seasonId),
          eq(marketOrders.itemKey, itemKey),
          eq(marketOrders.side, side),
          eq(marketOrders.status, 'open'),
        ),
      )
      .groupBy(marketOrders.price)
      .orderBy(side === 'buy' ? desc(marketOrders.price) : asc(marketOrders.price))
      .limit(15);
  return { bids: await levels('buy'), asks: await levels('sell') };
}

export async function priceHistory(db: DbOrTx, seasonId: string, itemKey: string, limit = 200) {
  const rows = await db
    .select({
      price: marketFills.price,
      qty: marketFills.qty,
      npc: marketFills.npc,
      at: marketFills.createdAt,
    })
    .from(marketFills)
    .where(and(eq(marketFills.seasonId, seasonId), eq(marketFills.itemKey, itemKey)))
    .orderBy(desc(marketFills.createdAt))
    .limit(limit);
  return rows.reverse();
}

/** Last price and 24h volume for every item (market overview). */
export async function marketSummary(db: DbOrTx, seasonId: string) {
  const res = await db.execute<{
    item_key: string;
    last_price: number;
    volume: number;
    best_ask: number | null;
    best_bid: number | null;
  }>(sql`
    select i.key as item_key,
      (select price from market_fills f where f.season_id = ${seasonId} and f.item_key = i.key and not f.npc order by created_at desc limit 1) as last_price,
      (select coalesce(sum(qty),0)::int from market_fills f where f.season_id = ${seasonId} and f.item_key = i.key and not f.npc) as volume,
      (select min(price) from market_orders o where o.season_id = ${seasonId} and o.item_key = i.key and o.side = 'sell' and o.status = 'open') as best_ask,
      (select max(price) from market_orders o where o.season_id = ${seasonId} and o.item_key = i.key and o.side = 'buy' and o.status = 'open') as best_bid
    from item_types i where i.season_id = ${seasonId} and i.stackable`);
  return res.rows;
}

export async function myOrders(db: DbOrTx, playerId: string) {
  return db
    .select()
    .from(marketOrders)
    .where(and(eq(marketOrders.playerId, playerId), eq(marketOrders.status, 'open')))
    .orderBy(desc(marketOrders.createdAt));
}
