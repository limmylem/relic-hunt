import type { GameConfig, Recipe, RecipeInput, Role } from '@relic/shared';
import { RAW_RESOURCES, REGIONS, rareKey } from '@relic/shared';
import type { Rng } from './rng';

/** Global multipliers from world events and anti-stall tiers. */
export interface YieldModifiers {
  yieldMultiplier: number;
  rareMultiplier: number;
}

export const NO_MODIFIERS: YieldModifiers = { yieldMultiplier: 1, rareMultiplier: 1 };

export interface ActionPlan {
  energyCost: number;
  /** Duration in game minutes (divide by the season multiplier for real time). */
  durationMinutes: number;
}

export interface ItemDelta {
  item: string;
  qty: number;
}

/** Raws a role may gather. */
export function gatherableRaws(role: Role): string[] {
  return RAW_RESOURCES.filter((r) => r.role === role).map((r) => r.key);
}

export function canGather(role: Role, raw: string): boolean {
  return gatherableRaws(role).includes(raw);
}

export function gatherPlan(role: Role, config: GameConfig): ActionPlan {
  const g = config.actions.gather;
  const mult = role === 'trader' ? g.traderDurationMultiplier : 1;
  return { energyCost: g.energyCost, durationMinutes: g.durationMinutes * mult };
}

export interface GatherInput {
  role: Role;
  raw: string;
  region: string;
  rareSources: Record<string, Role[]>;
  modifiers: YieldModifiers;
}

/** Resolve a gather. Server-side only; `rng` is seeded from the action id. */
export function resolveGather(rng: Rng, input: GatherInput, config: GameConfig): ItemDelta[] {
  const g = config.actions.gather;
  if (!canGather(input.role, input.raw))
    throw new Error(`${input.role} cannot gather ${input.raw}`);
  const region = REGIONS.find((r) => r.key === input.region);
  const regionBonus = region?.yieldBonus[input.raw] ?? 1;
  const base = rng.int(g.yieldMin, g.yieldMax) + (input.role === 'trader' ? g.traderYieldBonus : 0);
  const qty = Math.max(1, Math.round(base * regionBonus * input.modifiers.yieldMultiplier));
  const out: ItemDelta[] = [{ item: input.raw, qty }];

  const rareMult =
    (input.role === 'miner' ? g.minerRareMultiplier : 1) * input.modifiers.rareMultiplier;
  if (rng.chance(Math.min(1, g.rareChance * rareMult)))
    out.push({ item: rareKey(input.raw), qty: 1 });

  // Stray finds: rares for which this role is the secondary source.
  const strays = Object.entries(input.rareSources)
    .filter(([, roles]) => roles.slice(1).includes(input.role))
    .map(([key]) => key)
    .sort();
  if (
    strays.length > 0 &&
    rng.chance(Math.min(1, g.strayRareChance * input.modifiers.rareMultiplier))
  ) {
    out.push({ item: rng.pick(strays), qty: 1 });
  }
  return mergeDeltas(out);
}

export function craftPlan(recipe: Recipe, role: Role, config: GameConfig): ActionPlan {
  const c = config.actions.craft;
  const mult = role === 'smith' ? c.smithDurationMultiplier : 1;
  return {
    energyCost: recipe.energyCost,
    durationMinutes: Math.round(recipe.durationMinutes * mult),
  };
}

export function canCraft(recipe: Recipe, role: Role): boolean {
  return recipe.role === role && recipe.tier < 4;
}

export interface CraftResult {
  success: boolean;
  /** On failure, inputs returned to the player. */
  refunds: ItemDelta[];
}

/** Inputs scaled by a craft quantity. */
export function scaledInputs(recipe: Recipe, times = 1): RecipeInput[] {
  return recipe.inputs.map((i) => ({ item: i.item, qty: i.qty * times }));
}

export function failChance(role: Role, config: GameConfig): number {
  const c = config.actions.craft;
  return c.failChance * (role === 'smith' ? c.smithFailMultiplier : 1);
}

export function resolveCraft(
  rng: Rng,
  recipe: Recipe,
  role: Role,
  config: GameConfig,
): CraftResult {
  if (!rng.chance(failChance(role, config))) return { success: true, refunds: [] };
  const fraction = config.actions.craft.failRefundFraction;
  const refunds = recipe.inputs
    .map((i) => ({ item: i.item, qty: Math.floor(i.qty * fraction) }))
    .filter((d) => d.qty > 0);
  return { success: false, refunds };
}

export function mergeDeltas(deltas: ItemDelta[]): ItemDelta[] {
  const map = new Map<string, number>();
  for (const d of deltas) map.set(d.item, (map.get(d.item) ?? 0) + d.qty);
  return [...map].map(([item, qty]) => ({ item, qty }));
}
