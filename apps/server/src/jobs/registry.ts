import type { AppCtx } from '../context';
import { currentSeason } from '../modules/seasons/service';
import { checkAndPause } from '../modules/integrity/checker';
import { economyTick, seasonTick } from '../modules/seasons/lifecycle';
import { resolveActionsJob } from './resolve-actions';

export interface JobDef {
  cron: string;
  run: (ctx: AppCtx) => Promise<unknown>;
}

async function invariantsJob(ctx: AppCtx) {
  const s = await currentSeason(ctx.db);
  if (s && ['live', 'ritual', 'registration'].includes(s.status)) await checkAndPause(ctx, s.id);
}

/** All recurring jobs. Each is idempotent; tests call `run` directly. */
export const JOBS = {
  'resolve-actions': { cron: '* * * * *', run: resolveActionsJob },
  'season-tick': { cron: '* * * * *', run: seasonTick },
  'economy-tick': { cron: '7 * * * *', run: economyTick },
  invariants: { cron: '*/10 * * * *', run: invariantsJob },
} satisfies Record<string, JobDef>;

export type JobName = keyof typeof JOBS;
