import type { GameConfig } from '@relic/shared';

export interface NpcQuote {
  /** Price the NPC pays when a player sells to it. */
  buyPrice: number;
  /** Price the NPC charges when a player buys from it. */
  sellPrice: number;
}

/**
 * NPC quote for an item. `drift` is a fraction (e.g. -0.1 = 10% cheaper) that
 * moves with net NPC flow. `demand` (>= 1) comes from demand-surge events and
 * raises only what the NPC pays.
 */
export function npcQuote(
  refValue: number,
  drift: number,
  demand: number,
  config: GameConfig,
): NpcQuote {
  const { spread } = config.economy.npc;
  const mid = refValue * (1 + drift);
  const buyPrice = Math.max(1, Math.floor(mid * (1 - spread) * demand));
  const sellPrice = Math.max(buyPrice + 1, Math.ceil(mid * (1 + spread)));
  return { buyPrice, sellPrice };
}

/**
 * New drift after the NPC trades `qty` units. When players sell to the NPC
 * (npcBought) the price falls; when they buy from it the price rises.
 */
export function applyNpcFlow(
  drift: number,
  qty: number,
  npcBought: boolean,
  config: GameConfig,
): number {
  const { driftPerUnit, maxDrift } = config.economy.npc;
  const next = drift + (npcBought ? -1 : 1) * qty * driftPerUnit;
  return Math.max(-maxDrift, Math.min(maxDrift, next));
}

/** Drift relaxes back toward zero over time. */
export function decayDrift(drift: number, gameHours: number, config: GameConfig): number {
  return drift * Math.pow(1 - config.economy.npc.driftDecayPerHour, gameHours);
}
