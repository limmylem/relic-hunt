import { describe, expect, it } from 'vitest';
import { gameConfig } from '@relic/shared';
import {
  availableBonus,
  catchUpBonus,
  grantEnergy,
  regenEnergy,
  spendEnergy,
  viewEnergy,
  type EnergyState,
} from './energy';
import { DAY_MS, MINUTE_MS } from './time';

const t0 = new Date('2026-01-01T00:00:00Z');
const at = (ms: number) => new Date(t0.getTime() + ms);
const state = (over: Partial<EnergyState> = {}): EnergyState => ({
  energy: 0,
  updatedAt: t0,
  bonusGranted: 0,
  bonusSpent: 0,
  joinedAt: t0,
  ...over,
});

describe('energy', () => {
  it('regenerates one point per configured minutes', () => {
    expect(regenEnergy(0, t0, at(40 * MINUTE_MS), 1, gameConfig)).toBeCloseTo(10);
  });
  it('caps at max so offline time is not banked', () => {
    expect(regenEnergy(0, t0, at(10 * DAY_MS), 1, gameConfig)).toBe(gameConfig.energy.max);
  });
  it('time multiplier speeds regen', () => {
    expect(regenEnergy(0, t0, at(10 * MINUTE_MS), 4, gameConfig)).toBeCloseTo(10);
  });
  it('never regenerates energy that is above max (overflow kept, not grown)', () => {
    expect(regenEnergy(130, t0, at(DAY_MS), 1, gameConfig)).toBe(130);
  });
  it('spends regular energy and refuses when short', () => {
    const s = spendEnergy(state({ energy: 15 }), 10, t0, 1, gameConfig)!;
    expect(s.energy).toBe(5);
    expect(spendEnergy(state({ energy: 5 }), 10, t0, 1, gameConfig)).toBeNull();
  });
  it('spends bonus first', () => {
    const s = spendEnergy(state({ energy: 50, bonusGranted: 30 }), 40, t0, 1, gameConfig)!;
    expect(s.bonusSpent).toBe(30);
    expect(s.energy).toBe(40);
  });
  it('catch-up bonus decays linearly and is capped', () => {
    const s = state({ bonusGranted: 100 });
    const half = (gameConfig.energy.catchUp.decayDays / 2) * DAY_MS;
    expect(availableBonus(s, at(half), 1, gameConfig)).toBe(50);
    expect(availableBonus(s, at(half * 3), 1, gameConfig)).toBe(0);
    expect(catchUpBonus(1000, gameConfig)).toBe(gameConfig.energy.catchUp.maxBonus);
    expect(catchUpBonus(0, gameConfig)).toBe(0);
  });
  it('grants allow overflow up to the cap', () => {
    const s = grantEnergy(state({ energy: 100 }), 500, t0, 1, gameConfig);
    expect(s.energy).toBe(gameConfig.energy.overflowCap);
  });
  it('view reports time to next point', () => {
    const v = viewEnergy(state({ energy: 10.5 }), t0, 1, gameConfig);
    expect(v.energy).toBe(10);
    expect(v.nextPointInMs).toBe(2 * MINUTE_MS);
  });
});
