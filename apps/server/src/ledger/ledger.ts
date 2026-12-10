/**
 * The ledger: the only code allowed to change balances or instance ownership.
 * Every movement writes a debit and a credit sharing ctx.txId, and updates the
 * materialised balance (inventory_stacks / item_instances.holder) under row
 * locks in the same transaction.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { conditionAt, mergeCondition } from '@relic/engine';
import { gameConfig, GOLD } from '@relic/shared';
import type { Tx } from '../db/tx';
import { inventoryStacks, itemInstances, ledgerEntries, type ProvenanceStep } from '../db/schema';
import { AppError, conflict } from '../lib/errors';
import { isSystem, type Holder } from './holders';

export interface LedgerCtx {
  seasonId: string;
  txId: string;
  reason: string;
  refType?: string;
  refId?: string;
  now: Date;
  /** Season time multiplier (condition decay). */
  multiplier: number;
}

export function ledgerCtx(
  seasonId: string,
  reason: string,
  now: Date,
  multiplier: number,
  ref?: { type: string; id: string },
): LedgerCtx {
  return {
    seasonId,
    txId: randomUUID(),
    reason,
    refType: ref?.type,
    refId: ref?.id,
    now,
    multiplier,
  };
}

interface StackRow {
  id: string;
  holder: string;
  qty: number;
  condition: number;
  conditionUpdatedAt: Date;
}

/** Ensure stack rows exist for the holders and lock them in a stable order. */
async function lockStacks(
  tx: Tx,
  seasonId: string,
  itemKey: string,
  holders: Holder[],
): Promise<Map<string, StackRow>> {
  const sorted = [...new Set(holders.filter((h) => !isSystem(h)))].sort();
  const out = new Map<string, StackRow>();
  for (const h of sorted) {
    await tx
      .insert(inventoryStacks)
      .values({ seasonId, holder: h, itemKey, qty: 0 })
      .onConflictDoNothing();
    const [row] = await tx
      .select({
        id: inventoryStacks.id,
        holder: inventoryStacks.holder,
        qty: inventoryStacks.qty,
        condition: inventoryStacks.condition,
        conditionUpdatedAt: inventoryStacks.conditionUpdatedAt,
      })
      .from(inventoryStacks)
      .where(
        and(
          eq(inventoryStacks.seasonId, seasonId),
          eq(inventoryStacks.holder, h),
          eq(inventoryStacks.itemKey, itemKey),
        ),
      )
      .for('update');
    if (!row) throw new Error('stack lock failed');
    out.set(h, row);
  }
  return out;
}

export interface MoveStackArgs {
  from: Holder;
  to: Holder;
  item: string;
  qty: number;
  /** Condition of units coming from a system holder (default 100). */
  sourceCondition?: number;
}

/** Condition decays only for decaying items; Gold and raws stay at 100. */
const decays = (item: string): boolean =>
  item !== GOLD && (item.startsWith('i_') || item.startsWith('c_'));

/**
 * Move `qty` of a stackable item. Throws 409 if the source lacks it. Returns
 * the condition of the moved units (for refunds and display).
 */
export async function moveStack(tx: Tx, ctx: LedgerCtx, args: MoveStackArgs): Promise<number> {
  const { from, to, item, qty } = args;
  if (!Number.isInteger(qty) || qty <= 0)
    throw new AppError(400, 'bad_qty', 'Quantity must be a positive integer');
  if (from === to) throw new AppError(400, 'same_holder', 'Cannot move to the same holder');
  if (isSystem(from) && isSystem(to)) throw new Error('system to system move');

  const rows = await lockStacks(tx, ctx.seasonId, item, [from, to]);
  const decayCfg = gameConfig;
  let movedCondition = args.sourceCondition ?? 100;

  const src = rows.get(from);
  if (src) {
    if (src.qty < qty) {
      throw conflict(`Not enough ${item}: have ${src.qty}, need ${qty}`, {
        item,
        have: src.qty,
        need: qty,
      });
    }
    movedCondition = decays(item)
      ? conditionAt(src.condition, src.conditionUpdatedAt, ctx.now, ctx.multiplier, decayCfg)
      : 100;
    await tx
      .update(inventoryStacks)
      .set({
        qty: sql`${inventoryStacks.qty} - ${qty}`,
        condition: src.qty - qty === 0 ? 100 : movedCondition,
        conditionUpdatedAt: ctx.now,
        updatedAt: ctx.now,
      })
      .where(eq(inventoryStacks.id, src.id));
  }

  const dst = rows.get(to);
  if (dst) {
    const dstCondition = decays(item)
      ? conditionAt(dst.condition, dst.conditionUpdatedAt, ctx.now, ctx.multiplier, decayCfg)
      : 100;
    const merged = decays(item) ? mergeCondition(dst.qty, dstCondition, qty, movedCondition) : 100;
    await tx
      .update(inventoryStacks)
      .set({
        qty: sql`${inventoryStacks.qty} + ${qty}`,
        condition: merged,
        conditionUpdatedAt: ctx.now,
        updatedAt: ctx.now,
      })
      .where(eq(inventoryStacks.id, dst.id));
  }

  await tx.insert(ledgerEntries).values([
    {
      seasonId: ctx.seasonId,
      txId: ctx.txId,
      holder: from,
      itemKey: item,
      delta: -qty,
      reason: ctx.reason,
      refType: ctx.refType,
      refId: ctx.refId,
      createdAt: ctx.now,
    },
    {
      seasonId: ctx.seasonId,
      txId: ctx.txId,
      holder: to,
      itemKey: item,
      delta: qty,
      reason: ctx.reason,
      refType: ctx.refType,
      refId: ctx.refId,
      createdAt: ctx.now,
    },
  ]);
  return movedCondition;
}

/** Lock instances FOR UPDATE (stable order) and return them. */
export async function lockInstances(tx: Tx, ids: string[]) {
  if (ids.length === 0) return [];
  const sorted = [...new Set(ids)].sort();
  return tx
    .select()
    .from(itemInstances)
    .where(inArray(itemInstances.id, sorted))
    .orderBy(itemInstances.id)
    .for('update');
}

/** Transfer a unique instance. Caller must have locked it (or call through here). */
export async function moveInstance(
  tx: Tx,
  ctx: LedgerCtx,
  args: { instanceId: string; from: Holder; to: Holder },
): Promise<void> {
  const [inst] = await lockInstances(tx, [args.instanceId]);
  if (!inst || inst.seasonId !== ctx.seasonId)
    throw new AppError(404, 'not_found', 'Item not found');
  if (inst.holder !== args.from) throw conflict('You no longer hold that item');
  if (args.from === args.to)
    throw new AppError(400, 'same_holder', 'Cannot move to the same holder');
  const step: ProvenanceStep = { holder: args.to, at: ctx.now.toISOString(), reason: ctx.reason };
  await tx
    .update(itemInstances)
    .set({
      holder: args.to,
      provenance: sql`${itemInstances.provenance} || ${JSON.stringify([step])}::jsonb`,
      version: sql`${itemInstances.version} + 1`,
    })
    .where(eq(itemInstances.id, inst.id));
  await tx.insert(ledgerEntries).values([
    {
      seasonId: ctx.seasonId,
      txId: ctx.txId,
      holder: args.from,
      itemKey: inst.itemKey,
      instanceId: inst.id,
      delta: -1,
      reason: ctx.reason,
      refType: ctx.refType,
      refId: ctx.refId,
      createdAt: ctx.now,
    },
    {
      seasonId: ctx.seasonId,
      txId: ctx.txId,
      holder: args.to,
      itemKey: inst.itemKey,
      instanceId: inst.id,
      delta: 1,
      reason: ctx.reason,
      refType: ctx.refType,
      refId: ctx.refId,
      createdAt: ctx.now,
    },
  ]);
}

/** Create a new unique instance (crafted component or the Relic). */
export async function mintInstance(
  tx: Tx,
  ctx: LedgerCtx,
  args: { item: string; to: Holder; craftedByPlayerId: string | null; from?: Holder },
): Promise<string> {
  const from = args.from ?? 'sys:craft';
  const [inst] = await tx
    .insert(itemInstances)
    .values({
      seasonId: ctx.seasonId,
      itemKey: args.item,
      holder: args.to,
      craftedByPlayerId: args.craftedByPlayerId,
      craftedAt: ctx.now,
      conditionUpdatedAt: ctx.now,
      provenance: [{ holder: args.to, at: ctx.now.toISOString(), reason: ctx.reason }],
    })
    .returning({ id: itemInstances.id });
  if (!inst) throw new Error('mint failed');
  await tx.insert(ledgerEntries).values([
    {
      seasonId: ctx.seasonId,
      txId: ctx.txId,
      holder: from,
      itemKey: args.item,
      instanceId: inst.id,
      delta: -1,
      reason: ctx.reason,
      refType: ctx.refType,
      refId: ctx.refId,
      createdAt: ctx.now,
    },
    {
      seasonId: ctx.seasonId,
      txId: ctx.txId,
      holder: args.to,
      itemKey: args.item,
      instanceId: inst.id,
      delta: 1,
      reason: ctx.reason,
      refType: ctx.refType,
      refId: ctx.refId,
      createdAt: ctx.now,
    },
  ]);
  return inst.id;
}

/** Read balances for a holder (no lock). */
export async function balancesOf(tx: Tx, seasonId: string, h: Holder) {
  return tx
    .select({
      itemKey: inventoryStacks.itemKey,
      qty: inventoryStacks.qty,
      condition: inventoryStacks.condition,
      conditionUpdatedAt: inventoryStacks.conditionUpdatedAt,
    })
    .from(inventoryStacks)
    .where(
      and(
        eq(inventoryStacks.seasonId, seasonId),
        eq(inventoryStacks.holder, h),
        sql`${inventoryStacks.qty} > 0`,
      ),
    );
}

/** Units counted against capacity (all stacks except Gold, plus instances). */
export async function usedCapacity(tx: Tx, seasonId: string, h: Holder): Promise<number> {
  const [stacks] = await tx
    .select({ n: sql<number>`coalesce(sum(${inventoryStacks.qty}), 0)::int` })
    .from(inventoryStacks)
    .where(
      and(
        eq(inventoryStacks.seasonId, seasonId),
        eq(inventoryStacks.holder, h),
        sql`${inventoryStacks.itemKey} <> ${GOLD}`,
      ),
    );
  const [inst] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(itemInstances)
    .where(and(eq(itemInstances.seasonId, seasonId), eq(itemInstances.holder, h)));
  return (stacks?.n ?? 0) + (inst?.n ?? 0);
}

/** Throws if the holder is over `capacity` (call after crediting a player). */
export async function assertCapacity(
  tx: Tx,
  seasonId: string,
  h: Holder,
  capacity: number,
): Promise<void> {
  const used = await usedCapacity(tx, seasonId, h);
  if (used > capacity)
    throw conflict(`Inventory full (${used}/${capacity}). Sell, use or upgrade storage.`, {
      used,
      capacity,
    });
}
