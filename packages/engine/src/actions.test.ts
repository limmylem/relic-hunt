import { describe, expect, it } from 'vitest';
import { gameConfig, rareKey } from '@relic/shared';
import {
  canGather,
  craftPlan,
  failChance,
  gatherPlan,
  NO_MODIFIERS,
  resolveCraft,
  resolveGather,
} from './actions';
import { generateSeason } from './recipes/generate';
import { createRng } from './rng';

const def = generateSeason('actions', gameConfig);

describe('gather', () => {
  it('only allows home raws', () => {
    expect(canGather('miner', 'iron_ore')).toBe(true);
    expect(canGather('miner', 'herbs')).toBe(false);
    expect(() =>
      resolveGather(
        createRng('x'),
        {
          role: 'miner',
          raw: 'herbs',
          region: 'crossroads',
          rareSources: def.rareSources,
          modifiers: NO_MODIFIERS,
        },
        gameConfig,
      ),
    ).toThrow();
  });

  it('yields within bounds and is deterministic per seed', () => {
    const input = {
      role: 'smith' as const,
      raw: 'coal',
      region: 'crossroads',
      rareSources: def.rareSources,
      modifiers: NO_MODIFIERS,
    };
    const a = resolveGather(createRng('g1'), input, gameConfig);
    expect(a).toEqual(resolveGather(createRng('g1'), input, gameConfig));
    const coal = a.find((d) => d.item === 'coal')!;
    expect(coal.qty).toBeGreaterThanOrEqual(gameConfig.actions.gather.yieldMin);
    expect(coal.qty).toBeLessThanOrEqual(gameConfig.actions.gather.yieldMax);
  });

  it('finds rares at roughly the configured rate, more for miners', () => {
    const rate = (role: 'miner' | 'smith', raw: string) => {
      let hits = 0;
      const n = 20000;
      for (let i = 0; i < n; i++) {
        const out = resolveGather(
          createRng(`r${i}`),
          {
            role,
            raw,
            region: 'crossroads',
            rareSources: def.rareSources,
            modifiers: NO_MODIFIERS,
          },
          gameConfig,
        );
        if (out.some((d) => d.item === rareKey(raw))) hits++;
      }
      return hits / n;
    };
    const base = gameConfig.actions.gather.rareChance;
    expect(rate('smith', 'coal')).toBeCloseTo(base, 2);
    expect(rate('miner', 'iron_ore')).toBeCloseTo(
      base * gameConfig.actions.gather.minerRareMultiplier,
      2,
    );
  });

  it('stray finds only yield rares the role is a secondary source for', () => {
    const allowed = new Set(
      Object.entries(def.rareSources)
        .filter(([, r]) => r.slice(1).includes('explorer'))
        .map(([k]) => k),
    );
    for (let i = 0; i < 3000; i++) {
      const out = resolveGather(
        createRng(`s${i}`),
        {
          role: 'explorer',
          raw: 'herbs',
          region: 'crossroads',
          rareSources: def.rareSources,
          modifiers: { yieldMultiplier: 1, rareMultiplier: 10 },
        },
        gameConfig,
      );
      for (const d of out)
        if (d.item.endsWith('__rare') && d.item !== rareKey('herbs'))
          expect(allowed.has(d.item)).toBe(true);
    }
  });

  it('region and modifiers scale yield', () => {
    const plain = resolveGather(
      createRng('m'),
      {
        role: 'miner',
        raw: 'iron_ore',
        region: 'crossroads',
        rareSources: def.rareSources,
        modifiers: NO_MODIFIERS,
      },
      gameConfig,
    )[0]!.qty;
    const boosted = resolveGather(
      createRng('m'),
      {
        role: 'miner',
        raw: 'iron_ore',
        region: 'deepholds',
        rareSources: def.rareSources,
        modifiers: { yieldMultiplier: 2, rareMultiplier: 1 },
      },
      gameConfig,
    )[0]!.qty;
    expect(boosted).toBeGreaterThan(plain);
  });

  it('trader runs take longer', () => {
    expect(gatherPlan('trader', gameConfig).durationMinutes).toBeGreaterThan(
      gatherPlan('miner', gameConfig).durationMinutes,
    );
  });
});

describe('craft', () => {
  const recipe = def.recipes.find((r) => r.tier === 2)!;
  it('smith crafts faster and fails less', () => {
    expect(craftPlan(recipe, 'smith', gameConfig).durationMinutes).toBeLessThan(
      craftPlan(recipe, 'miner', gameConfig).durationMinutes,
    );
    expect(failChance('smith', gameConfig)).toBeLessThan(failChance('miner', gameConfig));
  });
  it('failure refunds a fraction of inputs', () => {
    let failures = 0;
    for (let i = 0; i < 2000; i++) {
      const res = resolveCraft(createRng(`c${i}`), recipe, 'miner', gameConfig);
      if (!res.success) {
        failures++;
        for (const r of res.refunds) {
          const input = recipe.inputs.find((x) => x.item === r.item)!;
          expect(r.qty).toBe(Math.floor(input.qty * gameConfig.actions.craft.failRefundFraction));
        }
      }
    }
    expect(failures / 2000).toBeCloseTo(gameConfig.actions.craft.failChance, 1);
  });
});
