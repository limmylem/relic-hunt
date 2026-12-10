import { loadEnv } from '../env';
import { createDb } from './client';
import { runMigrations } from './migrate';

const env = loadEnv();
const { db, pool } = createDb(env.DATABASE_URL, 1);
await runMigrations(db);
await pool.end();
console.warn('migrations applied');
