import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { buildApp } from '../src/app';
import { createDb, type DbHandle } from '../src/db/client';
import { users } from '../src/db/schema';
import { loadEnv } from '../src/env';
import type { AppCtx } from '../src/context';
import { createSession, SESSION_COOKIE } from '../src/modules/auth/sessions';
import { createSeason } from '../src/modules/seasons/service';
import { clock } from '../src/lib/clock';
import { withTx } from '../src/db/tx';

const TEST_DB =
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/relic_test';

export interface TestApp {
  app: FastifyInstance;
  ctx: AppCtx;
  handle: DbHandle;
  close: () => Promise<void>;
}

export async function startTestApp(): Promise<TestApp> {
  const env = loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DB,
    DEV_ECHO_MAGIC_LINK: 'true',
    DISABLE_JOBS: 'true',
    ADMIN_EMAILS: 'admin@test.dev',
  } as NodeJS.ProcessEnv);
  const handle = createDb(TEST_DB, 20);
  const { app, ctx } = await buildApp(env, handle.db);
  await app.ready();
  return {
    app,
    ctx,
    handle,
    close: async () => {
      await app.close();
      await handle.pool.end();
    },
  };
}

/** Wipe all data between test files (schema stays). */
export async function resetDb(t: TestApp): Promise<void> {
  clock.reset();
  const res = await t.handle.db.execute<{ tablename: string }>(
    sql`select tablename from pg_tables where schemaname = 'public'`,
  );
  const names = res.rows.map((r) => `"${r.tablename}"`).join(', ');
  if (names) await t.handle.db.execute(sql.raw(`truncate ${names} restart identity cascade`));
}

export interface Client {
  userId: string;
  name: string;
  cookie: string;
  csrf: string;
  get: (url: string) => Promise<{ status: number; body: any }>;
  post: (
    url: string,
    payload?: unknown,
    opts?: { key?: string },
  ) => Promise<{ status: number; body: any }>;
  patch: (url: string, payload?: unknown) => Promise<{ status: number; body: any }>;
  del: (url: string) => Promise<{ status: number; body: any }>;
}

export async function makeUser(
  t: TestApp,
  name: string,
  opts: { admin?: boolean; ageHours?: number } = {},
): Promise<Client> {
  const createdAt = new Date(clock.now().getTime() - (opts.ageHours ?? 24 * 30) * 3_600_000);
  const [u] = await t.handle.db
    .insert(users)
    .values({
      email: `${name.toLowerCase()}@test.dev`,
      displayName: name,
      isAdmin: !!opts.admin,
      createdAt,
    })
    .returning();
  const s = await createSession(t.handle.db, u!.id);
  const headers = { cookie: `${SESSION_COOKIE}=${s.token}`, 'x-csrf-token': s.csrf };
  const send = async (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: unknown,
    key?: string,
  ) => {
    const res = await t.app.inject({
      method,
      url,
      headers: {
        ...headers,
        ...(method === 'GET' ? {} : { 'idempotency-key': key ?? randomUUID() }),
      },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };
  return {
    userId: u!.id,
    name,
    cookie: headers.cookie,
    csrf: s.csrf,
    get: (url) => send('GET', url),
    post: (url, payload, o) => send('POST', url, payload ?? {}, o?.key),
    patch: (url, payload) => send('PATCH', url, payload ?? {}),
    del: (url) => send('DELETE', url),
  };
}

export async function liveSeason(t: TestApp, opts: { seed?: string; multiplier?: number } = {}) {
  return withTx(t.handle.db, (tx) =>
    createSeason(tx, {
      seed: opts.seed ?? 'test-season',
      startsAt: new Date(clock.now().getTime() - 1000),
      timeMultiplier: opts.multiplier ?? 1,
    }),
  );
}

/** Join and return the player id. */
export async function join(c: Client, role: string, region = 'crossroads'): Promise<string> {
  const res = await c.post('/api/season/join', { role, region });
  if (res.status !== 200) throw new Error(`join failed: ${JSON.stringify(res.body)}`);
  return res.body.playerId;
}

export const expectOk = (res: { status: number; body: any }) => {
  if (res.status !== 200)
    throw new Error(`expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
  return res.body;
};
