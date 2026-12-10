import type { FastifyRequest } from 'fastify';
import { and, eq } from 'drizzle-orm';
import type { ZodType, ZodTypeDef } from 'zod';
import type { AppCtx } from '../context';
import { idempotencyKeys } from '../db/schema';
import { withTx, type Tx } from '../db/tx';
import { badRequest, conflict, unauthorized } from './errors';

/** Parse untrusted input with a zod schema or throw 400. */
export function parse<T>(schema: ZodType<T, ZodTypeDef, unknown>, data: unknown): T {
  const res = schema.safeParse(data);
  if (!res.success) throw badRequest('Invalid input', res.error.flatten());
  return res.data;
}

export interface AuthedUser {
  id: string;
  displayName: string;
  isAdmin: boolean;
  createdAt: Date;
  mutedUntil: Date | null;
  tradeFrozen: boolean;
  flagged: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthedUser | null;
    csrfToken: string | null;
  }
}

export function requireUser(req: FastifyRequest): AuthedUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

export type After = (fn: () => void) => void;

/**
 * Run a state-changing request: one transaction, an idempotency key stored in
 * the same transaction, and side effects (WebSocket pushes) only after commit.
 */
export async function mutate<T>(
  ctx: AppCtx,
  req: FastifyRequest,
  fn: (tx: Tx, after: After) => Promise<T>,
): Promise<T> {
  const user = requireUser(req);
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || key.length < 8 || key.length > 100) {
    throw badRequest('Missing Idempotency-Key header');
  }
  const effects: (() => void)[] = [];
  const result = await withTx(ctx.db, async (tx) => {
    const inserted = await tx
      .insert(idempotencyKeys)
      .values({ userId: user.id, key })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });
    if (inserted.length === 0) {
      const [row] = await tx
        .select()
        .from(idempotencyKeys)
        .where(and(eq(idempotencyKeys.userId, user.id), eq(idempotencyKeys.key, key)));
      if (!row || row.statusCode === null) throw conflict('Request already in progress');
      return { replay: true as const, value: row.response as T };
    }
    const value = await fn(tx, (cb) => effects.push(cb));
    await tx
      .update(idempotencyKeys)
      .set({ statusCode: 200, response: (value ?? null) as unknown })
      .where(and(eq(idempotencyKeys.userId, user.id), eq(idempotencyKeys.key, key)));
    return { replay: false as const, value };
  });
  if (!result.replay) {
    for (const e of effects) {
      try {
        e();
      } catch (err) {
        ctx.log.error({ err }, 'post-commit effect failed');
      }
    }
  }
  return result.value;
}

/** Same as mutate but for system jobs and admin scripts (no idempotency key). */
export async function systemTx<T>(
  ctx: AppCtx,
  fn: (tx: Tx, after: After) => Promise<T>,
): Promise<T> {
  const effects: (() => void)[] = [];
  const value = await withTx(ctx.db, (tx) => fn(tx, (cb) => effects.push(cb)));
  for (const e of effects) {
    try {
      e();
    } catch (err) {
      ctx.log.error({ err }, 'post-commit effect failed');
    }
  }
  return value;
}
