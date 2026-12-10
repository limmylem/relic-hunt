import pg from 'pg';
import { createDb } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';

export const TEST_DB =
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/relic_test';

/** Fresh schema once per test run. */
export default async function setup(): Promise<void> {
  const client = new pg.Client({ connectionString: TEST_DB });
  await client.connect();
  await client.query(
    'drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;',
  );
  await client.end();
  const { db, pool } = createDb(TEST_DB, 1);
  await runMigrations(db);
  await pool.end();
}
