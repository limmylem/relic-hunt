import type { GameConfig, ItemType, Recipe, Role, SeasonDefinition, ThemeDef } from '@relic/shared';
import { RAW_RESOURCES, ROLES, THEMES, rareKey } from '@relic/shared';
import { createRng, type Rng } from '../rng';
import { computeDifficulty } from './analyze';
import { indexSeason } from './graph';
import { validateSeason } from './validate';

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/** Unique themed names: "Adjective Noun". */
function nameFactory(rng: Rng, theme: ThemeDef) {
  const used = new Set<string>();
  return (nouns: readonly string[]): string => {
    for (let i = 0; i < 500; i++) {
      const name = `${rng.pick(theme.adjectives)} ${rng.pick(nouns)}`;
      if (!used.has(name)) {
        used.add(name);
        return name;
      }
    }
    throw new Error('name pool exhausted');
  };
}

function rawItems(config: GameConfig): ItemType[] {
  const out: ItemType[] = [];
  const gpv = config.economy.goldPerValuePoint;
  for (const raw of RAW_RESOURCES) {
    out.push({
      key: raw.key,
      name: raw.name,
      tier: 1,
      role: raw.role,
      rare: false,
      stackable: true,
      refValue: raw.baseValue * gpv,
      decays: false,
    });
    out.push({
      key: rareKey(raw.key),
      name: raw.rareName,
      tier: 1,
      role: raw.role,
      rare: true,
      stackable: true,
      refValue: raw.baseValue * gpv * config.economy.rareValueMultiplier,
      decays: false,
    });
  }
  return out;
}

/** Each role is the secondary ("stray find") source for 3 rares from one other role. */
function assignRareSources(rng: Rng): Record<string, Role[]> {
  const shift = rng.int(1, ROLES.length - 1);
  const secondaryOf = (role: Role): Role => ROLES[(ROLES.indexOf(role) + shift) % ROLES.length]!;
  const out: Record<string, Role[]> = {};
  for (const raw of RAW_RESOURCES) out[rareKey(raw.key)] = [raw.role, secondaryOf(raw.role)];
  return out;
}

function craftCost(config: GameConfig, tier: 2 | 3) {
  const c = tier === 2 ? config.actions.craft.tier2 : config.actions.craft.tier3;
  return { energyCost: c.energyCost, durationMinutes: c.durationMinutes };
}

function buildIntermediates(
  rng: Rng,
  config: GameConfig,
  newName: (nouns: readonly string[]) => string,
  theme: ThemeDef,
): { items: ItemType[]; recipes: Recipe[] } {
  const rc = config.recipes;
  const items: ItemType[] = [];
  const recipes: Recipe[] = [];
  const rawUse = new Map<string, number>(RAW_RESOURCES.map((r) => [r.key, 0]));
  const leastUsed = (pool: typeof RAW_RESOURCES): (typeof RAW_RESOURCES)[number] => {
    const min = Math.min(...pool.map((r) => rawUse.get(r.key)!));
    return rng.pick(pool.filter((r) => rawUse.get(r.key) === min));
  };

  for (const role of ROLES) {
    for (let n = 0; n < rc.intermediatesPerRole; n++) {
      const own = RAW_RESOURCES.filter((r) => r.role === role);
      const foreign = RAW_RESOURCES.filter((r) => r.role !== role);
      const count = rng.int(rc.intermediateInputs.min, rc.intermediateInputs.max);
      // One own-domain raw, at least one foreign raw, the rest anywhere.
      const picks = [leastUsed(own), leastUsed(foreign)];
      while (picks.length < count) {
        const remaining = RAW_RESOURCES.filter((r) => !picks.includes(r));
        picks.push(leastUsed(remaining));
      }
      for (const p of picks) rawUse.set(p.key, rawUse.get(p.key)! + 1);
      const name = newName(theme.intermediateNouns);
      const key = `i_${slug(name)}`;
      items.push({
        key,
        name,
        tier: 2,
        role,
        rare: false,
        stackable: true,
        refValue: 0,
        decays: true,
      });
      recipes.push({
        output: key,
        role,
        tier: 2,
        inputs: picks.map((p) => ({
          item: p.key,
          qty: rng.int(rc.intermediateInputQty.min, rc.intermediateInputQty.max),
        })),
        ...craftCost(config, 2),
      });
    }
  }
  return { items, recipes };
}

function buildComponents(
  rng: Rng,
  config: GameConfig,
  newName: (nouns: readonly string[]) => string,
  theme: ThemeDef,
  intermediates: ItemType[],
): { items: ItemType[]; recipes: Recipe[] } {
  const rc = config.recipes;
  // Every role gets one component; the rest go to distinct random roles.
  const extra = rng.sample(ROLES, Math.min(ROLES.length, rc.componentCount - ROLES.length));
  const owners = rng.shuffle([...ROLES, ...extra]).slice(0, rc.componentCount);
  while (owners.length < rc.componentCount) owners.push(rng.pick(ROLES));

  const use = new Map<string, number>(intermediates.map((i) => [i.key, 0]));
  const rares = rng.shuffle(RAW_RESOURCES.map((r) => rareKey(r.key)));
  const items: ItemType[] = [];
  const recipes: Recipe[] = [];

  owners.forEach((role, idx) => {
    const count = rng.int(rc.componentInputs.min, rc.componentInputs.max);
    const pickFrom = (pool: ItemType[]): ItemType => {
      const min = Math.min(...pool.map((i) => use.get(i.key)!));
      return rng.pick(pool.filter((i) => use.get(i.key) === min));
    };
    // At least one intermediate from another role, so the crafter must trade.
    const foreign = intermediates.filter((i) => i.role !== role);
    const chosen: ItemType[] = [pickFrom(foreign)];
    const roleOf = (i: ItemType) => i.role;
    while (chosen.length < count) {
      const remaining = intermediates.filter((i) => !chosen.includes(i));
      chosen.push(pickFrom(remaining));
    }
    // Guarantee two distinct producing roles among intermediates.
    if (new Set(chosen.map(roleOf)).size < 2) {
      const other = intermediates.filter((i) => i.role !== chosen[0]!.role);
      chosen[chosen.length - 1] = pickFrom(other);
    }
    for (const c of chosen) use.set(c.key, use.get(c.key)! + 1);

    const name = newName(theme.componentNouns);
    const key = `c_${slug(name)}`;
    items.push({
      key,
      name,
      tier: 3,
      role,
      rare: false,
      stackable: false,
      refValue: 0,
      decays: true,
    });
    recipes.push({
      output: key,
      role,
      tier: 3,
      inputs: [
        ...chosen.map((c) => ({
          item: c.key,
          qty: rng.int(rc.componentInputQty.min, rc.componentInputQty.max),
        })),
        {
          item: rares[idx % rares.length]!,
          qty: rng.int(rc.componentRareQty.min, rc.componentRareQty.max),
        },
      ],
      ...craftCost(config, 3),
    });
  });
  return { items, recipes };
}

/** Fill in crafted items' reference values from their inputs. */
function priceCraftedItems(items: ItemType[], recipes: Recipe[], config: GameConfig): void {
  const idx = indexSeason({ items, recipes });
  for (const tier of [2, 3, 4] as const) {
    for (const item of items.filter((i) => i.tier === tier)) {
      const recipe = idx.recipes.get(item.key)!;
      const inputValue = recipe.inputs.reduce(
        (sum, i) => sum + (idx.items.get(i.item)?.refValue ?? 0) * i.qty,
        0,
      );
      item.refValue = Math.max(1, Math.round(inputValue * config.economy.craftedValueMarkup));
    }
  }
}

/** Build one candidate season (may violate constraints). */
export function buildCandidate(
  seed: string,
  attempt: number,
  config: GameConfig,
): SeasonDefinition {
  const rng = createRng(`${seed}#${attempt}`);
  const theme = rng.pick(THEMES);
  const newName = nameFactory(rng, theme);
  const raws = rawItems(config);
  const rareSources = assignRareSources(rng);
  const inter = buildIntermediates(rng, config, newName, theme);
  const comps = buildComponents(rng, config, newName, theme, inter.items);
  const relicKey = 'relic';
  const relicItem: ItemType = {
    key: relicKey,
    name: theme.relicName,
    tier: 4,
    role: null,
    rare: false,
    stackable: false,
    refValue: 0,
    decays: false,
  };
  const relicRecipe: Recipe = {
    output: relicKey,
    role: null,
    tier: 4,
    inputs: comps.items.map((c) => ({ item: c.key, qty: 1 })),
    energyCost: config.economy.sinks.altarEnergy,
    durationMinutes: config.season.ritualMinutes,
  };
  const items = [...raws, ...inter.items, ...comps.items, relicItem];
  const recipes = [...inter.recipes, ...comps.recipes, relicRecipe];
  priceCraftedItems(items, recipes, config);
  const base = {
    seed,
    attempt,
    theme: theme.key,
    relic: { key: relicKey, name: theme.relicName, components: comps.items.map((c) => c.key) },
    items,
    recipes,
    rareSources,
  };
  return { ...base, difficulty: computeDifficulty(base, config) };
}

/**
 * Generate a valid season from a seed. Deterministic: the same seed and config
 * always produce the same season. Retries derived seeds until all constraints hold.
 */
export function generateSeason(seed: string, config: GameConfig): SeasonDefinition {
  let lastErrors: string[] = [];
  for (let attempt = 0; attempt < config.recipes.maxAttempts; attempt++) {
    const candidate = buildCandidate(seed, attempt, config);
    lastErrors = validateSeason(candidate, config);
    if (lastErrors.length === 0) return candidate;
  }
  throw new Error(`could not generate a valid season for seed ${seed}: ${lastErrors.join('; ')}`);
}
