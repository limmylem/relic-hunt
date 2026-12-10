import { describe, expect, it } from 'vitest';
import { gameConfig, ROLES } from '@relic/shared';
import { simulateSeason, type SimResult } from './simulate';

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const band = gameConfig.season.targetBandDays;

function runs(players: number, seeds: number): SimResult[] {
  return Array.from({ length: seeds }, (_, s) =>
    simulateSeason({ seed: `balance-${players}-${s}`, players, maxDays: band.max * 2 }, gameConfig),
  );
}

describe.each([20, 50, 200])('balance with %i players', (players) => {
  const results = runs(players, players === 200 ? 3 : 5);

  it('time to Relic lands in the target band (median)', () => {
    const days = results.map((r) => r.daysToRelic ?? Infinity);
    const m = median(days);
    expect(m).toBeGreaterThanOrEqual(band.min);
    expect(m).toBeLessThanOrEqual(band.max);
  });

  it('hoarding never wins', () => {
    expect(results.every((r) => r.winner?.strategy !== 'hoarder')).toBe(true);
  });

  it('no role is useless: every role gathers and crafts components', () => {
    for (const role of ROLES) {
      expect(results.reduce((s, r) => s + r.rawGatheredByRole[role], 0)).toBeGreaterThan(0);
      expect(results.reduce((s, r) => s + r.componentsCraftedByRole[role], 0)).toBeGreaterThan(0);
    }
  });

  it('the economy neither collapses nor hyper-inflates', () => {
    for (const r of results) {
      expect(r.goldSupplyEnd).toBeGreaterThan(r.goldSupplyStart * 0.5);
      expect(r.goldSupplyEnd).toBeLessThan(r.goldSupplyStart * 10);
    }
  });
});

it('is deterministic', () => {
  const a = simulateSeason({ seed: 'det', players: 12, maxDays: 3 }, gameConfig);
  const b = simulateSeason({ seed: 'det', players: 12, maxDays: 3 }, gameConfig);
  expect(a).toEqual(b);
});
