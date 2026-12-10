import { and, desc, eq, inArray, lte, or, sql } from 'drizzle-orm';
import { gameConfig, GOLD, type CreateTradeBody, type TradeLine } from '@relic/shared';
import type { DbOrTx, Tx } from '../../db/tx';
import { gifts, itemInstances, seasonMilestones, tradeItems, trades, users } from '../../db/schema';
import { holder } from '../../ledger/holders';
import {
  assertCapacity,
  ledgerCtx,
  lockInstances,
  moveInstance,
  moveStack,
  type LedgerCtx,
} from '../../ledger/ledger';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import type { AuthedUser } from '../../lib/http';
import { linkedFlagged } from '../abuse/signals';
import { lockPlayerById, type PlayerCtx } from '../players/context';
import { playerByName } from '../players/service';
import type { SeasonRow } from '../seasons/service';

type TradeRow = typeof trades.$inferSelect;
type ItemRow = typeof tradeItems.$inferSelect;

function assertCanTrade(user: AuthedUser, now: Date, minAgeHours: number) {
  if (user.tradeFrozen) throw forbidden('Trading is frozen on your account');
  const ageH = (now.getTime() - user.createdAt.getTime()) / 3_600_000;
  if (ageH < minAgeHours) throw forbidden(`Accounts must be ${minAgeHours}h old to do that`);
}

async function counterparty(tx: Tx, pc: PlayerCtx, user: AuthedUser, name: string) {
  const other = await playerByName(tx, pc.season.id, name);
  if (other.player.id === pc.player.id) throw badRequest('You cannot trade with yourself');
  if (other.user.tradeFrozen) throw conflict('That player cannot trade right now');
  if (await linkedFlagged(tx, user.id, other.user.id)) {
    throw forbidden('Trades between these accounts are blocked pending review');
  }
  return other;
}

/** Validate lines against the item catalogue and merge duplicate stack lines. */
function normaliseLines(
  pc: PlayerCtx,
  lines: TradeLine[],
): { itemKey?: string; qty?: number; instanceId?: string }[] {
  const stacks = new Map<string, number>();
  const instances = new Set<string>();
  for (const l of lines) {
    if ('instanceId' in l) {
      instances.add(l.instanceId);
    } else {
      const item = pc.idx.items.get(l.itemKey);
      if (l.itemKey !== GOLD && (!item || !item.stackable))
        throw badRequest(`Unknown or non-stackable item ${l.itemKey}`);
      stacks.set(l.itemKey, (stacks.get(l.itemKey) ?? 0) + l.qty);
    }
  }
  return [
    ...[...stacks].map(([itemKey, qty]) => ({ itemKey, qty })),
    ...[...instances].map((instanceId) => ({ instanceId })),
  ];
}

/** Move a list of lines between holders through the ledger. */
async function moveLines(
  tx: Tx,
  lctx: LedgerCtx,
  lines: Pick<ItemRow, 'itemKey' | 'qty' | 'instanceId'>[],
  from: string,
  to: string,
) {
  const insts = lines.filter((l) => l.instanceId).map((l) => l.instanceId!);
  await lockInstances(tx, insts);
  for (const l of [...lines].sort((a, b) =>
    (a.instanceId ?? a.itemKey).localeCompare(b.instanceId ?? b.itemKey),
  )) {
    if (l.instanceId) await moveInstance(tx, lctx, { instanceId: l.instanceId, from, to });
    else await moveStack(tx, lctx, { from, to, item: l.itemKey, qty: l.qty });
  }
}

async function instanceKeys(tx: Tx, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({
      id: itemInstances.id,
      itemKey: itemInstances.itemKey,
      seasonId: itemInstances.seasonId,
    })
    .from(itemInstances)
    .where(inArray(itemInstances.id, ids));
  return new Map(rows.map((r) => [r.id, r.itemKey]));
}

export async function createTrade(
  tx: Tx,
  pc: PlayerCtx,
  user: AuthedUser,
  body: CreateTradeBody,
  now: Date,
) {
  assertCanTrade(user, now, gameConfig.trades.minAccountAgeHours);
  const other = await counterparty(tx, pc, user, body.toPlayerName);
  const [{ n } = { n: 0 }] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(trades)
    .where(and(eq(trades.fromPlayerId, pc.player.id), eq(trades.status, 'open')));
  if (n >= gameConfig.trades.maxOpenOffersPerPlayer) throw conflict('Too many open trade offers');
  const offer = normaliseLines(pc, body.offer);
  const request = normaliseLines(pc, body.request);
  const keys = await instanceKeys(
    tx,
    [...offer, ...request].filter((l) => l.instanceId).map((l) => l.instanceId!),
  );

  const [trade] = await tx
    .insert(trades)
    .values({
      seasonId: pc.season.id,
      fromPlayerId: pc.player.id,
      toPlayerId: other.player.id,
      message: body.message,
      createdAt: now,
      expiresAt: new Date(now.getTime() + gameConfig.trades.expiryHours * 3_600_000),
    })
    .returning();
  const rows = [
    ...offer.map((l) => ({ side: 'offer', ...l })),
    ...request.map((l) => ({ side: 'request', ...l })),
  ].map((l) => {
    const itemKey = l.instanceId ? keys.get(l.instanceId) : l.itemKey;
    if (!itemKey) throw notFound('Item not found');
    return {
      tradeId: trade!.id,
      side: l.side,
      itemKey,
      qty: l.qty ?? 1,
      instanceId: l.instanceId ?? null,
    };
  });
  const inserted = await tx.insert(tradeItems).values(rows).returning();
  // Lock the proposer's side in escrow now.
  const lctx = ledgerCtx(pc.season.id, 'trade_escrow', now, pc.season.timeMultiplier, {
    type: 'trade',
    id: trade!.id,
  });
  await moveLines(
    tx,
    lctx,
    inserted.filter((i) => i.side === 'offer'),
    holder.player(pc.player.id),
    holder.tradeEscrow(trade!.id),
  );
  return { trade: trade!, toUserId: other.user.id };
}

async function lockTrade(
  tx: Tx,
  id: string,
  seasonId: string,
): Promise<{ trade: TradeRow; items: ItemRow[] }> {
  const [trade] = await tx.select().from(trades).where(eq(trades.id, id)).for('update');
  if (!trade || trade.seasonId !== seasonId) throw notFound('Trade not found');
  const items = await tx.select().from(tradeItems).where(eq(tradeItems.tradeId, id));
  return { trade, items };
}

/** Accept: lock the counterparty's side and swap everything in one transaction. */
export async function acceptTrade(tx: Tx, pc: PlayerCtx, user: AuthedUser, id: string, now: Date) {
  assertCanTrade(user, now, gameConfig.trades.minAccountAgeHours);
  const { trade, items } = await lockTrade(tx, id, pc.season.id);
  if (trade.toPlayerId !== pc.player.id) throw forbidden('This offer is not for you');
  if (trade.status !== 'open') throw conflict(`This offer is ${trade.status}`);
  if (trade.expiresAt <= now) throw conflict('This offer has expired');
  const proposer = await lockPlayerById(tx, trade.fromPlayerId);
  const [proposerUser] = await tx.select().from(users).where(eq(users.id, proposer.userId));
  if (proposerUser?.tradeFrozen) throw conflict('That player cannot trade right now');
  if (await linkedFlagged(tx, user.id, proposer.userId))
    throw forbidden('Trades between these accounts are blocked pending review');

  const lctx = ledgerCtx(pc.season.id, 'trade', now, pc.season.timeMultiplier, {
    type: 'trade',
    id,
  });
  await moveLines(
    tx,
    lctx,
    items.filter((i) => i.side === 'request'),
    holder.player(pc.player.id),
    holder.player(proposer.id),
  );
  await moveLines(
    tx,
    lctx,
    items.filter((i) => i.side === 'offer'),
    holder.tradeEscrow(id),
    holder.player(pc.player.id),
  );
  await assertCapacity(tx, pc.season.id, holder.player(pc.player.id), pc.player.capacity);
  await assertCapacity(tx, pc.season.id, holder.player(proposer.id), proposer.capacity);
  await tx
    .update(trades)
    .set({ status: 'completed', closedAt: now, version: trade.version + 1 })
    .where(eq(trades.id, id));

  const comps = items.filter((i) => i.instanceId && pc.idx.items.get(i.itemKey)?.tier === 3);
  if (comps.length > 0) {
    await tx.insert(seasonMilestones).values({
      seasonId: pc.season.id,
      kind: 'big_trade',
      playerId: pc.player.id,
      title: `A component changed hands: ${comps.map((c) => pc.idx.items.get(c.itemKey)!.name).join(', ')}`,
      data: { tradeId: id, lines: items.length },
      createdAt: now,
    });
  }
  return { trade, proposerUserId: proposer.userId };
}

/** Cancel (proposer), decline (counterparty) or expire (system): return escrow. */
export async function closeTrade(
  tx: Tx,
  season: SeasonRow,
  id: string,
  now: Date,
  by: { playerId: string | null; status: 'cancelled' | 'declined' | 'expired' },
) {
  const { trade, items } = await lockTrade(tx, id, season.id);
  if (trade.status !== 'open') throw conflict(`This offer is ${trade.status}`);
  if (by.status === 'cancelled' && trade.fromPlayerId !== by.playerId)
    throw forbidden('Only the proposer can cancel');
  if (by.status === 'declined' && trade.toPlayerId !== by.playerId)
    throw forbidden('Only the recipient can decline');
  const lctx = ledgerCtx(season.id, 'trade_return', now, season.timeMultiplier, {
    type: 'trade',
    id,
  });
  await moveLines(
    tx,
    lctx,
    items.filter((i) => i.side === 'offer'),
    holder.tradeEscrow(id),
    holder.player(trade.fromPlayerId),
  );
  await tx
    .update(trades)
    .set({ status: by.status, closedAt: now, version: trade.version + 1 })
    .where(eq(trades.id, id));
  return trade;
}

export async function expiredTradeIds(db: DbOrTx, seasonId: string, now: Date): Promise<string[]> {
  const rows = await db
    .select({ id: trades.id })
    .from(trades)
    .where(
      and(eq(trades.seasonId, seasonId), eq(trades.status, 'open'), lte(trades.expiresAt, now)),
    )
    .limit(500);
  return rows.map((r) => r.id);
}

export async function listTrades(db: DbOrTx, playerId: string) {
  const rows = await db
    .select({
      trade: trades,
      fromName: sql<string>`(select display_name from users u join players p on p.user_id = u.id where p.id = ${trades.fromPlayerId})`,
      toName: sql<string>`(select display_name from users u join players p on p.user_id = u.id where p.id = ${trades.toPlayerId})`,
    })
    .from(trades)
    .where(or(eq(trades.fromPlayerId, playerId), eq(trades.toPlayerId, playerId)))
    .orderBy(desc(trades.createdAt))
    .limit(100);
  const ids = rows.map((r) => r.trade.id);
  const items = ids.length
    ? await db.select().from(tradeItems).where(inArray(tradeItems.tradeId, ids))
    : [];
  return rows.map((r) => ({
    ...r.trade,
    fromName: r.fromName,
    toName: r.toName,
    direction: r.trade.fromPlayerId === playerId ? 'outgoing' : 'incoming',
    offer: items.filter((i) => i.tradeId === r.trade.id && i.side === 'offer'),
    request: items.filter((i) => i.tradeId === r.trade.id && i.side === 'request'),
  }));
}

// ---------------------------------------------------------------- gifts

export async function giftItem(
  tx: Tx,
  pc: PlayerCtx,
  user: AuthedUser,
  body: { toPlayerName: string; line: TradeLine },
  now: Date,
) {
  const g = gameConfig.gifting;
  assertCanTrade(user, now, g.minAccountAgeHours);
  const other = await counterparty(tx, pc, user, body.toPlayerName);
  const isNew = (now.getTime() - user.createdAt.getTime()) / 86_400_000 < g.newAccountDays;
  const [line] = normaliseLines(pc, [body.line]);
  const itemKey = line!.instanceId
    ? (await instanceKeys(tx, [line!.instanceId])).get(line!.instanceId)
    : line!.itemKey;
  if (!itemKey) throw notFound('Item not found');
  const qty = line!.qty ?? 1;

  const since = new Date(now.getTime() - 86_400_000);
  const [sent] = await tx
    .select({
      units: sql<number>`coalesce(sum(case when ${gifts.itemKey} <> ${GOLD} then ${gifts.qty} else 0 end), 0)::int`,
      gold: sql<number>`coalesce(sum(case when ${gifts.itemKey} = ${GOLD} then ${gifts.qty} else 0 end), 0)::int`,
    })
    .from(gifts)
    .where(and(eq(gifts.fromPlayerId, pc.player.id), sql`${gifts.createdAt} > ${since}`));
  const unitCap = isNew ? g.dailyUnitCapNew : g.dailyUnitCap;
  const goldCap = isNew ? g.dailyGoldCapNew : g.dailyGoldCap;
  if (itemKey === GOLD && (sent?.gold ?? 0) + qty > goldCap)
    throw conflict(`Daily Gold gifting limit is ${goldCap}`);
  if (itemKey !== GOLD && (sent?.units ?? 0) + qty > unitCap)
    throw conflict(`Daily gifting limit is ${unitCap} items`);

  const lctx = ledgerCtx(pc.season.id, 'gift', now, pc.season.timeMultiplier, {
    type: 'gift',
    id: other.player.id,
  });
  await moveLines(
    tx,
    lctx,
    [{ itemKey, qty, instanceId: line!.instanceId ?? null }],
    holder.player(pc.player.id),
    holder.player(other.player.id),
  );
  await assertCapacity(tx, pc.season.id, holder.player(other.player.id), other.player.capacity);
  await tx
    .insert(gifts)
    .values({
      seasonId: pc.season.id,
      fromPlayerId: pc.player.id,
      toPlayerId: other.player.id,
      itemKey,
      qty,
      instanceId: line!.instanceId ?? null,
      createdAt: now,
    });
  return { toUserId: other.user.id };
}
