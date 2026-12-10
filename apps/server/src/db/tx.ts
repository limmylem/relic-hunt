import type { Db } from './client';

/** A Drizzle transaction handle. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type DbOrTx = Db | Tx;

const RETRYABLE = new Set(['40P01', '40001']); // deadlock, serialization failure
const MAX_ATTEMPTS = 4;

function pgCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code ?? e?.cause?.code;
}

/**
 * Run `fn` in a READ COMMITTED transaction; row locks provide isolation.
 * Deadlocks and serialization failures are retried (the whole tx rolled back).
 */
export async function withTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction(fn);
    } catch (err) {
      if (attempt < MAX_ATTEMPTS && RETRYABLE.has(pgCode(err) ?? '')) {
        await new Promise((r) =>
          setTimeout(r, 5 * attempt + Math.floor(attempt * 7 * (attempt % 3))),
        );
        continue;
      }
      throw err;
    }
  }
}
