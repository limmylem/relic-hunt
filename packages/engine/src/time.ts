/**
 * Game-time helpers. A season's time multiplier speeds everything up: a
 * duration of D minutes takes D / multiplier real minutes, and one "game day"
 * lasts 24 / multiplier real hours.
 */
export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** Real milliseconds for a duration given in game minutes. */
export function realMs(gameMinutes: number, multiplier: number): number {
  return Math.max(1000, Math.round((gameMinutes * MINUTE_MS) / multiplier));
}

/** Game days elapsed between two real timestamps. */
export function gameDaysBetween(from: Date, to: Date, multiplier: number): number {
  return Math.max(0, ((to.getTime() - from.getTime()) * multiplier) / DAY_MS);
}

/** Game hours elapsed between two real timestamps. */
export function gameHoursBetween(from: Date, to: Date, multiplier: number): number {
  return Math.max(0, ((to.getTime() - from.getTime()) * multiplier) / HOUR_MS);
}
