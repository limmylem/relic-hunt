import type { Env } from '../env';

/**
 * Error tracking hook. Posts a small JSON payload to ERROR_WEBHOOK_URL if set
 * (point it at Sentry's store endpoint via a relay, a Slack webhook, etc.).
 */
export function reportError(env: Env, err: unknown, context: Record<string, unknown> = {}): void {
  if (!env.ERROR_WEBHOOK_URL) return;
  const e =
    err instanceof Error
      ? { name: err.name, message: err.message, stack: err.stack }
      : { message: String(err) };
  fetch(env.ERROR_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ error: e, context, at: new Date().toISOString() }),
  }).catch(() => undefined);
}
