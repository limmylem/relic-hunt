import type { GameConfig, Tier } from '@relic/shared';
import { gameDaysBetween } from './time';

/** Condition (0-100) at `now`, decaying linearly from `condition` at `updatedAt`. */
export function conditionAt(
  condition: number,
  updatedAt: Date,
  now: Date,
  multiplier: number,
  config: GameConfig,
): number {
  const days = gameDaysBetween(updatedAt, now, multiplier);
  return Math.max(0, condition - days * config.economy.decay.percentPerDay);
}

/** Weighted-average condition when merging two stacks. */
export function mergeCondition(qtyA: number, condA: number, qtyB: number, condB: number): number {
  const total = qtyA + qtyB;
  if (total <= 0) return 100;
  return (qtyA * condA + qtyB * condB) / total;
}

export function isUsable(condition: number, config: GameConfig): boolean {
  return condition >= config.economy.decay.minUsableCondition;
}

export interface RepairCost {
  points: number;
  gold: number;
  /** Units of one of the item's raw inputs to consume. */
  rawUnits: number;
}

/** Cost to restore `units` of an item (stack units, or 1 instance) to 100. */
export function repairCost(
  tier: Tier,
  condition: number,
  units: number,
  config: GameConfig,
): RepairCost {
  const points = Math.max(0, Math.ceil(100 - condition));
  const d = config.economy.decay;
  const perPoint = tier === 3 ? d.repairGoldPerPoint.tier3 : d.repairGoldPerPoint.tier2;
  return {
    points,
    gold: Math.ceil(points * perPoint * units),
    rawUnits: points === 0 ? 0 : Math.ceil(points / d.repairPointsPerRaw),
  };
}
