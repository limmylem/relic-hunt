import { loadEnv } from './env';
import { createDb } from './db/client';
import { runMigrations } from './db/migrate';
import { buildApp } from './app';
import { startJobs } from './jobs';

const env = loadEnv();
const { db, pool } = createDb(env.DATABASE_URL);
await runMigrations(db);
const { app, ctx } = await buildApp(env, db);
const boss = env.DISABLE_JOBS ? null : await startJobs(ctx);

const shutdown = async () => {
  app.log.info('shutting down');
  await app.close();
  await boss?.stop({ graceful: true });
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ port: env.PORT, host: env.HOST });
