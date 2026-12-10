import type { ItemType, Recipe, Role, SeasonDefinition } from '@relic/shared';
import { ROLES } from '@relic/shared';

/** Fast lookups over a season definition. */
export interface SeasonIndex {
  items: Map<string, ItemType>;
  recipes: Map<string, Recipe>;
}

export function indexSeason(def: Pick<SeasonDefinition, 'items' | 'recipes'>): SeasonIndex {
  return {
    items: new Map(def.items.map((i) => [i.key, i])),
    recipes: new Map(def.recipes.map((r) => [r.output, r])),
  };
}

/**
 * Topological order of craftable items (inputs before outputs). Returns null
 * if there is a cycle or a recipe references an unknown item.
 */
export function topoOrder(idx: SeasonIndex): string[] | null {
  const order: string[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (key: string): boolean => {
    const s = state.get(key);
    if (s === 'done') return true;
    if (s === 'visiting') return false;
    if (!idx.items.has(key)) return false;
    state.set(key, 'visiting');
    const recipe = idx.recipes.get(key);
    if (recipe) {
      for (const input of recipe.inputs) if (!visit(input.item)) return false;
    }
    state.set(key, 'done');
    order.push(key);
    return true;
  };
  for (const key of idx.recipes.keys()) if (!visit(key)) return null;
  return order;
}

/**
 * Expand an item into total leaf (raw) requirements. Assumes no cycles.
 * Returns a map of raw item key → quantity.
 */
export function expandToRaws(idx: SeasonIndex, key: string, qty = 1): Map<string, number> {
  const out = new Map<string, number>();
  const walk = (k: string, q: number): void => {
    const recipe = idx.recipes.get(k);
    if (!recipe) {
      out.set(k, (out.get(k) ?? 0) + q);
      return;
    }
    for (const input of recipe.inputs) walk(input.item, input.qty * q);
  };
  walk(key, qty);
  return out;
}

/** Count of each craft performed to make `qty` of `key` (including itself). */
export function expandCrafts(idx: SeasonIndex, key: string, qty = 1): Map<string, number> {
  const out = new Map<string, number>();
  const walk = (k: string, q: number): void => {
    const recipe = idx.recipes.get(k);
    if (!recipe) return;
    out.set(k, (out.get(k) ?? 0) + q);
    for (const input of recipe.inputs) walk(input.item, input.qty * q);
  };
  walk(key, qty);
  return out;
}

/** Items a single role could make entirely on its own. */
export function soloProducible(
  idx: SeasonIndex,
  rareSources: Record<string, Role[]>,
  role: Role,
): Set<string> {
  const have = new Set<string>();
  for (const item of idx.items.values()) {
    if (item.tier !== 1) continue;
    if (!item.rare && item.role === role) have.add(item.key);
    if (item.rare && (rareSources[item.key] ?? []).includes(role)) have.add(item.key);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const recipe of idx.recipes.values()) {
      if (have.has(recipe.output)) continue;
      if (recipe.role !== null && recipe.role !== role) continue;
      if (recipe.inputs.every((i) => have.has(i.item))) {
        have.add(recipe.output);
        changed = true;
      }
    }
  }
  return have;
}

/** Role that produces an item: gatherer for raws, crafter otherwise. */
export function producerRole(idx: SeasonIndex, key: string): Role | null {
  const recipe = idx.recipes.get(key);
  if (recipe) return recipe.role;
  return idx.items.get(key)?.role ?? null;
}

export const emptyRoleRecord = (): Record<Role, number> =>
  Object.fromEntries(ROLES.map((r) => [r, 0])) as Record<Role, number>;
