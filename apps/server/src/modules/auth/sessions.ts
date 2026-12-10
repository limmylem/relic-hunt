import { and, eq, gt, isNull } from 'drizzle-orm';
import { gameConfig } from '@relic/shared';
import type { Db } from '../../db/client';
import { sessions, users } from '../../db/schema';
import { randomToken, sha256 } from '../../lib/hash';
import { clock } from '../../lib/clock';
import { DAY_MS } from '@relic/engine';

export const SESSION_COOKIE = 'relic_sid';

export async function createSession(
  db: Db,
  userId: string,
): Promise<{ token: string; csrf: string; expiresAt: Date }> {
  const token = randomToken();
  const csrf = randomToken(18);
  const expiresAt = new Date(clock.now().getTime() + gameConfig.sessions.ttlDays * DAY_MS);
  await db
    .insert(sessions)
    .values({ tokenHash: sha256(token), userId, csrfToken: csrf, expiresAt });
  return { token, csrf, expiresAt };
}

export async function loadSession(db: Db, token: string) {
  const [row] = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, sha256(token)),
        gt(sessions.expiresAt, clock.now()),
        isNull(users.deletedAt),
        isNull(users.bannedAt),
      ),
    );
  return row ?? null;
}

export async function destroySession(db: Db, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
}
