import { and, desc, eq, sql } from 'drizzle-orm';
import { gameConfig } from '@relic/shared';
import type { DbOrTx, Tx } from '../../db/tx';
import { chatMessages, reports } from '../../db/schema';
import { conflict, forbidden, notFound, tooMany } from '../../lib/errors';
import type { AuthedUser } from '../../lib/http';
import { maskProfanity } from './filter';

/** Per-user sliding window rate limit (in-process; single server). */
const recent = new Map<string, number[]>();
export function checkChatRate(userId: string, nowMs: number): void {
  const { max, windowSeconds } = gameConfig.chat.rateLimit;
  const window = (recent.get(userId) ?? []).filter((t) => nowMs - t < windowSeconds * 1000);
  if (window.length >= max) throw tooMany('You are sending messages too fast');
  window.push(nowMs);
  recent.set(userId, window);
}

export async function postMessage(
  tx: Tx,
  user: AuthedUser,
  channel: string,
  seasonId: string | null,
  body: string,
  now: Date,
) {
  if (user.mutedUntil && user.mutedUntil > now)
    throw forbidden(`You are muted until ${user.mutedUntil.toISOString()}`);
  checkChatRate(user.id, now.getTime());
  const [msg] = await tx
    .insert(chatMessages)
    .values({
      seasonId,
      channel,
      userId: user.id,
      displayName: user.displayName,
      body: maskProfanity(body),
      createdAt: now,
    })
    .returning();
  return msg!;
}

export async function systemMessage(
  db: DbOrTx,
  channel: string,
  seasonId: string | null,
  body: string,
) {
  const [msg] = await db
    .insert(chatMessages)
    .values({ seasonId, channel, displayName: 'The Chronicler', body, system: true })
    .returning();
  return msg!;
}

export async function history(db: DbOrTx, channel: string) {
  const rows = await db
    .select()
    .from(chatMessages)
    .where(and(eq(chatMessages.channel, channel), eq(chatMessages.hidden, false)))
    .orderBy(desc(chatMessages.createdAt))
    .limit(gameConfig.chat.historySize);
  return rows.reverse().map(publicMessage);
}

export const publicMessage = (m: typeof chatMessages.$inferSelect) => ({
  id: m.id,
  channel: m.channel,
  userId: m.userId,
  displayName: m.displayName,
  body: m.body,
  system: m.system,
  createdAt: m.createdAt,
});

export async function report(
  tx: Tx,
  user: AuthedUser,
  body: { messageId?: string; targetUserId?: string; reason: string },
) {
  let target = body.targetUserId ?? null;
  if (body.messageId) {
    const [msg] = await tx
      .update(chatMessages)
      .set({ reportCount: sql`${chatMessages.reportCount} + 1` })
      .where(eq(chatMessages.id, body.messageId))
      .returning();
    if (!msg) throw notFound('Message not found');
    target = msg.userId;
    if (msg.reportCount >= gameConfig.chat.autoHideReports)
      await tx.update(chatMessages).set({ hidden: true }).where(eq(chatMessages.id, msg.id));
  }
  if (!target) throw conflict('Nothing to report');
  if (target === user.id) throw conflict('You cannot report yourself');
  await tx
    .insert(reports)
    .values({
      reporterUserId: user.id,
      targetUserId: target,
      messageId: body.messageId ?? null,
      reason: body.reason,
    });
}
