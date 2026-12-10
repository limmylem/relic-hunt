/**
 * Dev helper: migrates, creates an admin user (dev@example.com, or the first
 * ADMIN_EMAILS entry) and, if no season is running, a live mini-season at
 * 60x speed. Sign in through the magic link with DEV_ECHO_MAGIC_LINK=true.
 * Refuses to run in production.
 */
import { sql } from 'drizzle-orm';
import { loadEnv } from '../env';
import { createDb } from '../db/client';
import { runMigrations } from '../db/migrate';
import { withTx } from '../db/tx';
import { users } from '../db/schema';
import { findOrCreateUser } from '../modules/auth/users';
import { createSeason, currentSeason } from '../modules/seasons/service';
import { clock } from '../lib/clock';

async function main() {
  const env = loadEnv();
  if (env.NODE_ENV === 'production') throw new Error('seed:dev is for development only');
  const { db, pool } = createDb(env.DATABASE_URL, 2);
  await runMigrations(db);
  const email = env.ADMIN_EMAILS.split(',')[0]?.trim() || 'dev@example.com';
  await withTx(db, async (tx) => {
    const { user } = await findOrCreateUser(tx, { email, nameHint: 'Admin', adminEmails: [email] });
    await tx
      .update(users)
      .set({ isAdmin: true })
      .where(sql`${users.id} = ${user.id}`);
    console.log(`Admin user: ${email} (${user.displayName})`);
    const existing = await currentSeason(tx);
    if (existing) {
      console.log(`Season ${existing.number} already ${existing.status}; not creating another.`);
      return;
    }
    const s = await createSeason(tx, {
      name: 'Dev mini-season',
      startsAt: new Date(clock.now().getTime() - 1000),
      timeMultiplier: 60,
      isMini: true,
    });
    console.log(`Created live mini-season #${s.number} at 60x speed.`);
  });
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
