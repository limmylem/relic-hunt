import { describe, expect, it } from 'vitest';
import { gameConfig, ROLES, type GameConfig } from '@relic/shared';
import { buildCandidate, generateSeason } from './generate';
import { validateSeason } from './validate';
import { indexSeason, soloProducible, topoOrder, producerRole } from './graph';

const SEEDS = Array.from({ length: 40 }, (_, i) => `test-seed-${i}`);

describe('generateSeason', () => {
  it('is deterministic for a seed', () => {
    expect(generateSeason('alpha', gameConfig)).toEqual(generateSeason('alpha', gameConfig));
  });

  it('differs across seeds', () => {
    const a = generateSeason('alpha', gameConfig);
    const b = generateSeason('beta', gameConfig);
    expect(a.recipes).not.toEqual(b.recipes);
  });

  it.each(SEEDS)('satisfies every constraint for %s', (seed) => {
    const def = generateSeason(seed, gameConfig);
    expect(validateSeason(def, gameConfig)).toEqual([]);
    const idx = indexSeason(def);

    // Solvable and acyclic.
    expect(topoOrder(idx)).not.toBeNull();
    // No role can make the relic alone.
    for (const role of ROLES)
      expect(soloProducible(idx, def.rareSources, role).has('relic')).toBe(false);
    // Every role owns a component.
    for (const role of ROLES) {
      expect(def.relic.components.some((c) => producerRole(idx, c) === role)).toBe(true);
    }
    // Each component: intermediates from >= 2 roles, plus a rare.
    for (const c of def.relic.components) {
      const r = idx.recipes.get(c)!;
      const roles = new Set(
        r.inputs
          .filter((i) => idx.items.get(i.item)!.tier === 2)
          .map((i) => producerRole(idx, i.item)),
      );
      expect(roles.size).toBeGreaterThanOrEqual(2);
      expect(r.inputs.some((i) => idx.items.get(i.item)!.rare)).toBe(true);
    }
    // Rares obtainable by >= 2 roles.
    for (const item of def.items.filter((i) => i.rare)) {
      expect(new Set(def.rareSources[item.key]).size).toBeGreaterThanOrEqual(2);
    }
    // Raw cost within band.
    expect(def.difficulty.totalRawCost).toBeGreaterThanOrEqual(gameConfig.recipes.rawCostBand.min);
    expect(def.difficulty.totalRawCost).toBeLessThanOrEqual(gameConfig.recipes.rawCostBand.max);
    // Shape.
    expect(def.items.filter((i) => i.tier === 1 && !i.rare)).toHaveLength(12);
    expect(def.items.filter((i) => i.tier === 2)).toHaveLength(12);
    expect(def.items.filter((i) => i.tier === 3)).toHaveLength(gameConfig.recipes.componentCount);
  });

  it('throws when the band is impossible', () => {
    const impossible: GameConfig = {
      ...gameConfig,
      recipes: { ...gameConfig.recipes, rawCostBand: { min: 1, max: 2 }, maxAttempts: 5 },
    };
    expect(() => generateSeason('x', impossible)).toThrow(/could not generate/);
  });
});

describe('validateSeason', () => {
  const base = () => structuredClone(buildCandidate('validator', 0, gameConfig));
  const loose: GameConfig = {
    ...gameConfig,
    recipes: { ...gameConfig.recipes, rawCostBand: { min: 0, max: 1_000_000 } },
  };

  it('detects cycles', () => {
    const def = base();
    const comp = def.recipes.find((r) => r.tier === 3)!;
    const inter = def.recipes.find((r) => r.output === comp.inputs[0]!.item)!;
    inter.inputs.push({ item: comp.output, qty: 1 });
    expect(validateSeason(def, loose).join()).toMatch(/cycle/);
  });

  it('detects a role that could make the relic alone', () => {
    const def = base();
    for (const r of def.recipes) if (r.role) r.role = 'miner';
    for (const k of Object.keys(def.rareSources)) def.rareSources[k] = ['miner', 'smith'];
    for (const i of def.items) if (i.tier === 1) i.role = 'miner';
    const errors = validateSeason(def, loose).join();
    expect(errors).toMatch(/can make the relic alone/);
    expect(errors).toMatch(/owns no component/);
  });

  it('detects rares with a single source', () => {
    const def = base();
    const key = Object.keys(def.rareSources)[0]!;
    def.rareSources[key] = [def.rareSources[key]![0]!];
    expect(validateSeason(def, loose).join()).toMatch(/obtainable by < 2 roles/);
  });

  it('detects components that use one role only', () => {
    const def = base();
    const idx = indexSeason(def);
    const comp = def.recipes.find((r) => r.tier === 3)!;
    const first = comp.inputs.find((i) => idx.items.get(i.item)!.tier === 2)!;
    const sameRole = def.items.filter(
      (i) => i.tier === 2 && i.role === idx.items.get(first.item)!.role,
    );
    comp.inputs = [
      ...sameRole.slice(0, 2).map((i) => ({ item: i.key, qty: 1 })),
      ...comp.inputs.filter((i) => idx.items.get(i.item)!.rare),
    ];
    expect(validateSeason(def, loose).join()).toMatch(/< 2 roles/);
  });
});
