import type { GameConfig, SeasonDefinition } from '@relic/shared';
import { ROLES } from '@relic/shared';
import { indexSeason, producerRole, soloProducible, topoOrder } from './graph';
import { computeDifficulty } from './analyze';

/**
 * Check every season constraint from the design doc. Returns a list of
 * human-readable violations; an empty list means the season is valid.
 */
export function validateSeason(
  def: Pick<SeasonDefinition, 'items' | 'recipes' | 'relic' | 'rareSources'>,
  config: GameConfig,
): string[] {
  const errors: string[] = [];
  const idx = indexSeason(def);

  if (idx.items.size !== def.items.length) errors.push('duplicate item keys');
  if (idx.recipes.size !== def.recipes.length) errors.push('duplicate recipes for one output');

  // 1 + 2. Solvable from raws, no cycles, all inputs known.
  const order = topoOrder(idx);
  if (!order) {
    errors.push('recipe graph has a cycle or an unknown input');
    return errors;
  }
  for (const item of def.items) {
    if (item.tier === 1 && idx.recipes.has(item.key)) errors.push(`raw ${item.key} has a recipe`);
    if (item.tier > 1 && !idx.recipes.has(item.key)) errors.push(`${item.key} has no recipe`);
  }

  const relic = idx.recipes.get(def.relic.key);
  if (!relic) {
    errors.push('relic has no recipe');
    return errors;
  }
  if (def.relic.components.length !== config.recipes.componentCount) {
    errors.push(`relic needs ${config.recipes.componentCount} components`);
  }
  const relicInputs = new Set(relic.inputs.map((i) => i.item));
  for (const c of def.relic.components) {
    if (!relicInputs.has(c)) errors.push(`relic recipe missing component ${c}`);
  }

  // 3. No role can produce the Relic alone.
  for (const role of ROLES) {
    if (soloProducible(idx, def.rareSources, role).has(def.relic.key)) {
      errors.push(`role ${role} can make the relic alone`);
    }
  }

  // 4. Every role owns at least one component.
  for (const role of ROLES) {
    if (!def.relic.components.some((c) => producerRole(idx, c) === role)) {
      errors.push(`role ${role} owns no component`);
    }
  }

  // 5. Each component needs intermediates from at least 2 different roles, plus a rare.
  for (const c of def.relic.components) {
    const recipe = idx.recipes.get(c);
    if (!recipe) continue;
    const intermediateRoles = new Set(
      recipe.inputs
        .filter((i) => idx.items.get(i.item)?.tier === 2)
        .map((i) => producerRole(idx, i.item)),
    );
    if (intermediateRoles.size < 2) errors.push(`component ${c} uses intermediates from < 2 roles`);
    if (!recipe.inputs.some((i) => idx.items.get(i.item)?.rare)) {
      errors.push(`component ${c} has no rare input`);
    }
  }

  // Intermediates must use at least one raw from another role's domain.
  for (const recipe of def.recipes) {
    if (recipe.tier !== 2) continue;
    if (!recipe.inputs.some((i) => producerRole(idx, i.item) !== recipe.role)) {
      errors.push(`intermediate ${recipe.output} uses only its own role's raws`);
    }
  }

  // 6. Every rare variant is obtainable by at least 2 roles.
  for (const item of def.items) {
    if (!item.rare) continue;
    const sources = new Set(def.rareSources[item.key] ?? []);
    if (sources.size < 2) errors.push(`rare ${item.key} obtainable by < 2 roles`);
  }

  // 7. Raw cost within band, and every role's raws are needed (no useless role).
  const difficulty = computeDifficulty(def, config);
  const band = config.recipes.rawCostBand;
  if (difficulty.totalRawCost < band.min || difficulty.totalRawCost > band.max) {
    errors.push(`total raw cost ${difficulty.totalRawCost} outside band ${band.min}-${band.max}`);
  }
  for (const role of ROLES) {
    if (difficulty.rawCostByRole[role] === 0) errors.push(`role ${role} raws are not needed`);
  }

  return errors;
}
