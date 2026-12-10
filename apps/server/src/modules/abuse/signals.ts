import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { gameConfig } from '@relic/shared';
import type { DbOrTx } from '../../db/tx';
import { auditLog, userSignals, users } from '../../db/schema';
import { sha256 } from '../../lib/hash';
import { clock } from '../../lib/clock';

/**
 * Multi-account heuristics. We store only salted hashes of IPs and device ids.
 * Accounts sharing a signal are flagged for admin review; trades and gifts
 * between linked flagged accounts are blocked (see `linkedFlagged`).
 */
export async function recordSignals(
  db: DbOrTx,
  salt: string,
  userId: string,
  signals: { ip?: string; device?: string },
): Promise<void> {
  const entries = Object.entries(signals).filter(([, v]) => !!v) as [string, string][];
  for (const [kind, value] of entries) {
    const valueHash = sha256(`${salt}:${kind}:${value}`);
    await db
      .insert(userSignals)
      .values({ userId, kind, valueHash })
      .onConflictDoUpdate({
        target: [userSignals.userId, userSignals.kind, userSignals.valueHash],
        set: { lastSeen: clock.now() },
      });
    const others = await db
      .selectDistinct({ userId: userSignals.userId })
      .from(userSignals)
      .where(
        and(
          eq(userSignals.kind, kind),
          eq(userSignals.valueHash, valueHash),
          ne(userSignals.userId, userId),
        ),
      );
    if (others.length + 1 >= gameConfig.antiAbuse.sharedSignalThreshold && others.length > 0) {
      const ids = [userId, ...others.map((o) => o.userId)];
      const newlyFlagged = await db
        .update(users)
        .set({ flagged: true, flagReason: `shared ${kind}` })
        .where(and(inArray(users.id, ids), eq(users.flagged, false)))
        .returning({ id: users.id });
      if (newlyFlagged.length > 0) {
        await db.insert(auditLog).values({
          action: 'abuse.flag',
          target: ids.join(','),
          data: { kind, reason: 'shared signal' },
        });
      }
    }
  }
}

/** True if both users are flagged and share at least one signal. */
export async function linkedFlagged(db: DbOrTx, a: string, b: string): Promise<boolean> {
  if (!gameConfig.antiAbuse.blockLinkedTrades) return false;
  const res = await db.execute<{ n: number }>(sql`
    select count(*)::int as n
    from user_signals s1
    join user_signals s2 on s1.kind = s2.kind and s1.value_hash = s2.value_hash
    join users u1 on u1.id = s1.user_id and u1.flagged
    join users u2 on u2.id = s2.user_id and u2.flagged
    where s1.user_id = ${a} and s2.user_id = ${b}`);
  return (res.rows[0]?.n ?? 0) > 0;
}
