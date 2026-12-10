/**
 * Boots the server for Playwright: wipes the e2e database, migrates, creates
 * a live season at 300x speed and serves the built web app. Only runs against
 * a database whose name contains "e2e".
 */
import pg from 'pg';
import { loadEnv } from '../env';
import { createDb } from '../db/client';
import { runMigrations } from '../db/migrate';
import { withTx } from '../db/tx';
import { buildApp } from '../app';
import { createSeason } from '../modules/seasons/service';
import { clock } from '../lib/clock';
import { gameConfig } from '@relic/shared';

const url = process.env.E2E_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/relic_e2e';
if (!/e2e/.test(new URL(url).pathname)) throw new Error('Refusing to wipe a non-e2e database');

const admin = new pg.Client({ connectionString: url.replace(/\/[^/]+$/, '/postgres') });
await admin.connect();
const exists = await admin.query('select 1 from pg_database where datname = $1', [
  new URL(url).pathname.slice(1),
]);
if (exists.rowCount === 0) await admin.query(`create database ${new URL(url).pathname.slice(1)}`);
await admin.end();

const wipe = new pg.Client({ connectionString: url });
await wipe.connect();
await wipe.query(
  'drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;',
);
await wipe.end();

const env = loadEnv({
  ...process.env,
  NODE_ENV: 'development',
  DATABASE_URL: url,
  PORT: process.env.E2E_PORT ?? '3100',
  PUBLIC_URL: `http://localhost:${process.env.E2E_PORT ?? '3100'}`,
  DEV_ECHO_MAGIC_LINK: 'true',
  DISABLE_JOBS: 'true',
  LOG_LEVEL: 'warn',
  WEB_DIST: process.env.WEB_DIST ?? new URL('../../../web/dist', import.meta.url).pathname,
});
// E2E accounts are seconds old; relax the account-age gates for this process only.
gameConfig.economy.market.minAccountAgeHours = 0;
gameConfig.trades.minAccountAgeHours = 0;
// Both browser contexts share 127.0.0.1, which would link and block them.
gameConfig.antiAbuse.blockLinkedTrades = false;

const { db } = createDb(env.DATABASE_URL);
await runMigrations(db);
await withTx(db, (tx) =>
  createSeason(tx, {
    seed: 'e2e-season',
    startsAt: new Date(clock.now().getTime() - 1000),
    timeMultiplier: 300,
    isMini: true,
  }),
);
const { app } = await buildApp(env, db);
await app.listen({ port: env.PORT, host: '127.0.0.1' });
