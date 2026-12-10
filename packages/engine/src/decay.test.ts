import { describe, expect, it } from 'vitest';
import { gameConfig } from '@relic/shared';
import { conditionAt, isUsable, mergeCondition, repairCost } from './decay';
import { DAY_MS } from './time';

const t0 = new Date('2026-01-01T00:00:00Z');

describe('decay', () => {
  it('loses configured percent per game day', () => {
    expect(conditionAt(100, t0, new Date(t0.getTime() + 3 * DAY_MS), 1, gameConfig)).toBeCloseTo(
      97,
    );
    expect(conditionAt(100, t0, new Date(t0.getTime() + DAY_MS), 10, gameConfig)).toBeCloseTo(90);
  });
  it('never goes below zero', () => {
    expect(conditionAt(5, t0, new Date(t0.getTime() + 100 * DAY_MS), 1, gameConfig)).toBe(0);
  });
  it('merges stacks by weighted average', () => {
    expect(mergeCondition(1, 100, 3, 80)).toBe(85);
  });
  it('usable threshold', () => {
    expect(isUsable(49, gameConfig)).toBe(false);
    expect(isUsable(50, gameConfig)).toBe(true);
  });
  it('repair cost scales with missing condition and units', () => {
    expect(repairCost(2, 100, 10, gameConfig).gold).toBe(0);
    const c = repairCost(3, 79.5, 1, gameConfig);
    expect(c.points).toBe(21);
    expect(c.gold).toBe(42);
    expect(c.rawUnits).toBe(2);
  });
});
