import type { DifficultyReport, GameConfig, Role, SeasonDefinition } from '@relic/shared';
import { ROLES } from '@relic/shared';
import {
  emptyRoleRecord,
  expandCrafts,
  expandToRaws,
  indexSeason,
  producerRole,
  type SeasonIndex,
} from './graph';

/** Longest chain of action-minutes needed to produce `key` (one gather per raw). */
function criticalPath(idx: SeasonIndex, key: string, gatherMinutes: number): number {
  const memo = new Map<string, number>();
  const walk = (k: string): number => {
    const cached = memo.get(k);
    if (cached !== undefined) return cached;
    const recipe = idx.recipes.get(k);
    const value = recipe
      ? recipe.durationMinutes + Math.max(0, ...recipe.inputs.map((i) => walk(i.item)))
      : gatherMinutes;
    memo.set(k, value);
    return value;
  };
  return walk(key);
}

export function computeDifficulty(
  def: Pick<SeasonDefinition, 'items' | 'recipes' | 'relic'>,
  config: GameConfig,
): DifficultyReport {
  const idx = indexSeason(def);
  const raws = expandToRaws(idx, def.relic.key);
  const rawCostByRole = emptyRoleRecord();
  let totalRawCost = 0;
  let rareCount = 0;
  for (const [key, qty] of raws) {
    const item = idx.items.get(key);
    if (!item) continue;
    if (item.rare) {
      rareCount += qty;
      continue;
    }
    if (item.role) rawCostByRole[item.role] += qty;
    totalRawCost += qty;
  }

  let crossRoleEdges = 0;
  const deps: Record<Role, Set<Role>> = Object.fromEntries(
    ROLES.map((r) => [r, new Set<Role>()]),
  ) as Record<Role, Set<Role>>;
  for (const recipe of def.recipes) {
    if (!recipe.role) continue;
    for (const input of recipe.inputs) {
      const item = idx.items.get(input.item);
      // Rares can be found by several roles, so they do not count as a hard dependency.
      if (item?.rare) continue;
      const producer = producerRole(idx, input.item);
      if (producer && producer !== recipe.role) {
        crossRoleEdges++;
        deps[recipe.role].add(producer);
      }
    }
  }
  const dependsOnRoles = emptyRoleRecord();
  for (const r of ROLES) dependsOnRoles[r] = deps[r].size;

  const componentsByRole = emptyRoleRecord();
  for (const c of def.relic.components) {
    const role = producerRole(idx, c);
    if (role) componentsByRole[role]++;
  }

  const g = config.actions.gather;
  const avgYield = (g.yieldMin + g.yieldMax) / 2;
  let estimatedEnergy = Math.ceil(totalRawCost / avgYield) * g.energyCost;
  for (const [key, count] of expandCrafts(idx, def.relic.key)) {
    estimatedEnergy += (idx.recipes.get(key)?.energyCost ?? 0) * count;
  }

  return {
    rawCostByRole,
    totalRawCost,
    rareCount,
    criticalPathMinutes: criticalPath(idx, def.relic.key, g.durationMinutes),
    crossRoleEdges,
    dependsOnRoles,
    componentsByRole,
    estimatedEnergy,
  };
}
