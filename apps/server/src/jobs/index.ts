import PgBoss from 'pg-boss';
import type { AppCtx } from '../context';
import { JOBS, type JobName } from './registry';

/** Start pg-boss and schedule recurring jobs. Each job is idempotent. */
export async function startJobs(ctx: AppCtx): Promise<PgBoss> {
  const boss = new PgBoss({ connectionString: ctx.env.DATABASE_URL, schema: 'pgboss' });
  boss.on('error', (err) => ctx.log.error({ err }, 'pg-boss error'));
  await boss.start();
  for (const [name, job] of Object.entries(JOBS) as [JobName, (typeof JOBS)[JobName]][]) {
    await boss.createQueue(name);
    await boss.schedule(name, job.cron);
    await boss.work(name, async () => {
      try {
        await job.run(ctx);
      } catch (err) {
        ctx.log.error({ err, job: name }, 'job failed');
        throw err;
      }
    });
  }
  ctx.log.info('background jobs started');
  return boss;
}
