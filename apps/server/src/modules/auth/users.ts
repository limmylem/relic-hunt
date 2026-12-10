import { eq } from 'drizzle-orm';
import type { DbOrTx } from '../../db/tx';
import { users } from '../../db/schema';
import { shortCode } from '../../lib/hash';

/** Derive a safe default display name. */
function defaultName(base: string): string {
  const clean = base.replace(/[^A-Za-z0-9_]/g, '').slice(0, 14) || 'Relic';
  return `${clean}_${shortCode(4)}`;
}

export async function findOrCreateUser(
  db: DbOrTx,
  opts: { email?: string; discordId?: string; nameHint: string; adminEmails: string[] },
) {
  const existing = opts.email
    ? await db.select().from(users).where(eq(users.email, opts.email))
    : await db.select().from(users).where(eq(users.discordId, opts.discordId!));
  if (existing[0]) return { user: existing[0], created: false };
  const [user] = await db
    .insert(users)
    .values({
      email: opts.email ?? null,
      discordId: opts.discordId ?? null,
      displayName: defaultName(opts.nameHint),
      isAdmin: !!opts.email && opts.adminEmails.includes(opts.email),
    })
    .returning();
  return { user: user!, created: true };
}
