import { and, eq } from 'drizzle-orm';
import { conditionAt, expandToRaws, repairCost } from '@relic/engine';
import { gameConfig, GOLD, type Tier } from '@relic/shared';
import type { Tx } from '../../db/tx';
import { inventoryStacks, itemInstances } from '../../db/schema';
import { holder } from '../../ledger/holders';
import { ledgerCtx, lockInstances, moveStack } from '../../ledger/ledger';
import { badRequest, conflict, notFound } from '../../lib/errors';
import type { PlayerCtx } from '../players/context';

/** Repairs consume Gold (burned) plus the cheapest non-rare raw in the item's tree. */
function repairMaterial(pc: PlayerCtx, itemKey: string): string {
  const raws = [...expandToRaws(pc.idx, itemKey).keys()]
    .filter((k) => !pc.idx.items.get(k)?.rare)
    .sort();
  const sorted = raws.sort(
    (a, b) => pc.idx.items.get(a)!.refValue - pc.idx.items.get(b)!.refValue || a.localeCompare(b),
  );
  if (!sorted[0]) throw badRequest('That item cannot be repaired');
  return sorted[0];
}

export async function repairItem(
  tx: Tx,
  pc: PlayerCtx,
  target: { itemKey?: string; instanceId?: string },
  now: Date,
) {
  const me = holder.player(pc.player.id);
  const mult = pc.season.timeMultiplier;
  let itemKey: string;
  let condition: number;
  let units: number;
  if (target.instanceId) {
    const [inst] = await lockInstances(tx, [target.instanceId]);
    if (!inst || inst.holder !== me) throw notFound('You do not hold that item');
    itemKey = inst.itemKey;
    condition = conditionAt(inst.condition, inst.conditionUpdatedAt, now, mult, gameConfig);
    units = 1;
  } else {
    itemKey = target.itemKey!;
    const [stack] = await tx
      .select()
      .from(inventoryStacks)
      .where(
        and(
          eq(inventoryStacks.seasonId, pc.season.id),
          eq(inventoryStacks.holder, me),
          eq(inventoryStacks.itemKey, itemKey),
        ),
      )
      .for('update');
    if (!stack || stack.qty === 0) throw notFound('You do not hold that item');
    condition = conditionAt(stack.condition, stack.conditionUpdatedAt, now, mult, gameConfig);
    units = stack.qty;
  }
  const item = pc.idx.items.get(itemKey);
  if (!item?.decays) throw badRequest('That item does not wear out');
  const cost = repairCost(item.tier as Tier, condition, units, gameConfig);
  if (cost.points === 0) throw conflict('Already in perfect condition');
  const material = repairMaterial(pc, itemKey);
  const lctx = ledgerCtx(pc.season.id, 'repair', now, mult, {
    type: 'item',
    id: target.instanceId ?? itemKey,
  });
  if (cost.gold > 0)
    await moveStack(tx, lctx, { from: me, to: holder.burn, item: GOLD, qty: cost.gold });
  if (cost.rawUnits > 0)
    await moveStack(tx, lctx, { from: me, to: holder.burn, item: material, qty: cost.rawUnits });
  // Condition is an attribute, not a quantity: updating it does not move anything.
  if (target.instanceId) {
    await tx
      .update(itemInstances)
      .set({ condition: 100, conditionUpdatedAt: now })
      .where(eq(itemInstances.id, target.instanceId));
  } else {
    await tx
      .update(inventoryStacks)
      .set({ condition: 100, conditionUpdatedAt: now })
      .where(
        and(
          eq(inventoryStacks.seasonId, pc.season.id),
          eq(inventoryStacks.holder, me),
          eq(inventoryStacks.itemKey, itemKey),
        ),
      );
  }
  return { ...cost, material };
}
