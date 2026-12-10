import { simulateSeason } from '@relic/engine';
import { gameConfig } from '@relic/shared';
import { randomUUID } from 'node:crypto';

/** Run the headless balancing simulator (pure engine code) for the admin panel. */
export function runSimulation(opts: { players: number; seed?: string; maxDays: number }) {
  const res = simulateSeason(
    { seed: opts.seed ?? randomUUID(), players: opts.players, maxDays: opts.maxDays },
    gameConfig,
  );
  // Drop the per-tick series to keep the response small.
  return { ...res, series: res.series.filter((_, i) => i % 6 === 0) };
}
