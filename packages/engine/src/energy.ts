import type { GameConfig } from '@relic/shared';
import { gameDaysBetween, MINUTE_MS } from './time';

/** Persisted energy state for a player. */
export interface EnergyState {
  /** Regular energy at `updatedAt` (may be fractional; may exceed max via bonuses). */
  energy: number;
  updatedAt: Date;
  /** Catch-up bonus granted on join, and how much of it has been spent. */
  bonusGranted: number;
  bonusSpent: number;
  joinedAt: Date;
}

export interface EnergyView {
  /** Regular energy now. */
  energy: number;
  /** Catch-up bonus still available now. */
  bonus: number;
  total: number;
  max: number;
  /** ms until the next whole point of regular energy (null if full). */
  nextPointInMs: number | null;
}

/** Regular energy at `now`, regenerating up to max (bonuses above max are kept, never regen past). */
export function regenEnergy(
  energy: number,
  updatedAt: Date,
  now: Date,
  multiplier: number,
  config: GameConfig,
): number {
  const max = config.energy.max;
  if (energy >= max) return energy;
  const minutes = Math.max(0, (now.getTime() - updatedAt.getTime()) / MINUTE_MS) * multiplier;
  return Math.min(max, energy + minutes / config.energy.regenMinutesPerPoint);
}

/** Catch-up bonus available at `now` (linear decay over `decayDays`). */
export function availableBonus(
  state: EnergyState,
  now: Date,
  multiplier: number,
  config: GameConfig,
): number {
  if (state.bonusGranted <= 0) return 0;
  const days = gameDaysBetween(state.joinedAt, now, multiplier);
  const remainingFraction = Math.max(0, 1 - days / config.energy.catchUp.decayDays);
  return Math.max(0, Math.floor(state.bonusGranted * remainingFraction) - state.bonusSpent);
}

export function viewEnergy(
  state: EnergyState,
  now: Date,
  multiplier: number,
  config: GameConfig,
): EnergyView {
  const energy = regenEnergy(state.energy, state.updatedAt, now, multiplier, config);
  const bonus = availableBonus(state, now, multiplier, config);
  const max = config.energy.max;
  const frac = energy - Math.floor(energy);
  const msPerPoint = (config.energy.regenMinutesPerPoint * MINUTE_MS) / multiplier;
  return {
    energy: Math.floor(energy),
    bonus,
    total: Math.floor(energy) + bonus,
    max,
    nextPointInMs: energy >= max ? null : Math.ceil((1 - frac) * msPerPoint),
  };
}

/**
 * Spend `cost` energy at `now`, bonus first. Returns the new state, or null if
 * there is not enough. Pure: the caller persists the result.
 */
export function spendEnergy(
  state: EnergyState,
  cost: number,
  now: Date,
  multiplier: number,
  config: GameConfig,
): EnergyState | null {
  const energy = regenEnergy(state.energy, state.updatedAt, now, multiplier, config);
  const bonus = availableBonus(state, now, multiplier, config);
  if (Math.floor(energy) + bonus < cost) return null;
  const fromBonus = Math.min(bonus, cost);
  return {
    ...state,
    energy: energy - (cost - fromBonus),
    updatedAt: now,
    bonusSpent: state.bonusSpent + fromBonus,
  };
}

/** Add energy (login bonus, invites, refunds), allowing overflow up to the cap. */
export function grantEnergy(
  state: EnergyState,
  amount: number,
  now: Date,
  multiplier: number,
  config: GameConfig,
): EnergyState {
  const energy = regenEnergy(state.energy, state.updatedAt, now, multiplier, config);
  return { ...state, energy: Math.min(config.energy.overflowCap, energy + amount), updatedAt: now };
}

/** Catch-up bonus a player receives when joining `daysLate` game days after go-live. */
export function catchUpBonus(daysLate: number, config: GameConfig): number {
  const c = config.energy.catchUp;
  return Math.min(c.maxBonus, Math.floor(Math.max(0, daysLate) * c.perDayLate));
}
