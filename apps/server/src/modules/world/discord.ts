import type { Env } from '../../env';
import type { FastifyBaseLogger } from 'fastify';

/** Post to the optional Discord webhook. Never throws. */
export async function postDiscord(
  env: Env,
  log: FastifyBaseLogger,
  content: string,
): Promise<void> {
  if (!env.DISCORD_WEBHOOK_URL) return;
  try {
    const res = await fetch(env.DISCORD_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: content.slice(0, 1900), allowed_mentions: { parse: [] } }),
    });
    if (!res.ok) log.warn({ status: res.status }, 'discord webhook failed');
  } catch (err) {
    log.warn({ err }, 'discord webhook error');
  }
}
