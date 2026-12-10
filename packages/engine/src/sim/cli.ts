/* Balancing CLI: pnpm sim [players...] [--seeds N] [--days D] */
import { gameConfig } from '@relic/shared';
import { simulateSeason, type SimResult } from './simulate';

const args = process.argv.slice(2);
const flag = (name: string, def: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const sizes = args.filter((a, i) => /^\d+$/.test(a) && !args[i - 1]?.startsWith('--')).map(Number);
const seeds = flag('seeds', 5);
const maxDays = flag('days', gameConfig.season.targetBandDays.max * 2);

for (const players of sizes.length ? sizes : [20, 50, 200]) {
  const runs: SimResult[] = [];
  for (let s = 0; s < seeds; s++)
    runs.push(simulateSeason({ seed: `sim-${players}-${s}`, players, maxDays }, gameConfig));
  const days = runs.map((r) => r.daysToRelic ?? Infinity);
  const winners: Record<string, number> = {};
  for (const r of runs)
    if (r.winner) winners[r.winner.strategy] = (winners[r.winner.strategy] ?? 0) + 1;
  console.log(`\n== ${players} players, ${seeds} seeds ==`);
  console.log(
    'days to relic:',
    days.map((d) => (Number.isFinite(d) ? d.toFixed(1) : 'none')).join(', '),
  );
  console.log('winning strategies:', winners);
  const r0 = runs[0]!;
  console.log('progress by strategy (seed 0):', r0.progressByStrategy);
  console.log(
    'components by role (seed 0):',
    r0.componentsCraftedByRole,
    'raw by role:',
    r0.rawGatheredByRole,
  );
  console.log(
    `gold: start ${r0.goldSupplyStart} end ${r0.goldSupplyEnd} burned ${r0.goldBurned} sunk ${r0.goldSunk}; energy use ${r0.energyUtilisation}`,
  );
}
