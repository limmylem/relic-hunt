import type { AppCtx } from '../context';
import { resolveActionsJob } from './resolve-actions';

export interface JobDef {
  cron: string;
  run: (ctx: AppCtx) => Promise<unknown>;
}

/** All recurring jobs. Tests call `run` directly. */
export const JOBS = {
  'resolve-actions': { cron: '* * * * *', run: resolveActionsJob },
} satisfies Record<string, JobDef>;

export type JobName = keyof typeof JOBS;
