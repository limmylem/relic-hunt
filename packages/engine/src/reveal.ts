import type { Recipe, Role, SeasonDefinition } from '@relic/shared';

/**
 * Recipes a player may see: those their role can craft, the Relic itself
 * (inputs only, the components are public knowledge once named), and recipes
 * revealed by published clues.
 */
export function visibleRecipes(
  def: Pick<SeasonDefinition, 'recipes'>,
  role: Role | null,
  revealed: ReadonlySet<string>,
): Recipe[] {
  return def.recipes.filter(
    (r) => (role !== null && r.role === role) || r.tier === 4 || revealed.has(r.output),
  );
}

/** Recipes not yet visible to anyone (candidates for clues). */
export function hiddenRecipeKeys(
  def: Pick<SeasonDefinition, 'recipes'>,
  revealed: ReadonlySet<string>,
): string[] {
  return def.recipes.filter((r) => r.tier < 4 && !revealed.has(r.output)).map((r) => r.output);
}
