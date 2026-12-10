import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import { ZodError } from 'zod';
import { gameConfig } from '@relic/shared';
import type { AppCtx } from './context';
import type { Db } from './db/client';
import type { Env } from './env';
import { AppError, forbidden } from './lib/errors';
import { reportError } from './lib/error-hook';
import { Hub } from './ws/hub';
import { loadSession, SESSION_COOKIE } from './modules/auth/sessions';
import { registerRoutes } from './routes';
import { wsRoutes } from './ws/routes';
import { staticRoutes } from './static';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function buildApp(env: Env, db: Db): Promise<{ app: FastifyInstance; ctx: AppCtx }> {
  const app = Fastify({
    logger:
      env.NODE_ENV === 'test'
        ? false
        : { level: env.LOG_LEVEL, redact: ['req.headers.cookie', 'req.headers["x-csrf-token"]'] },
    trustProxy: true,
    bodyLimit: 64 * 1024,
  });
  const ctx: AppCtx = { db, env, hub: new Hub(), log: app.log };

  await app.register(cookie);
  app.decorateRequest('user', null);
  app.decorateRequest('csrfToken', null);

  // Authenticate from the session cookie, and enforce the double-submit CSRF token.
  app.addHook('onRequest', async (req) => {
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return;
    const row = await loadSession(db, token);
    if (!row) return;
    req.user = {
      id: row.user.id,
      displayName: row.user.displayName,
      isAdmin: row.user.isAdmin,
      createdAt: row.user.createdAt,
      mutedUntil: row.user.mutedUntil,
      tradeFrozen: row.user.tradeFrozen,
      flagged: row.user.flagged,
    };
    req.csrfToken = row.session.csrfToken;
    if (
      !SAFE.has(req.method) &&
      req.url.startsWith('/api/') &&
      !req.url.startsWith('/api/webhooks/')
    ) {
      if (req.headers['x-csrf-token'] !== row.session.csrfToken)
        throw forbidden('Missing or invalid CSRF token');
    }
  });

  await app.register(rateLimit, {
    global: true,
    max: gameConfig.rateLimits.globalPerMinute,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.user?.id ?? req.ip,
    allowList: (req) => env.NODE_ENV === 'test' && req.headers['x-test-rate-limit'] !== 'on',
  });
  await app.register(websocket);

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply
        .status(err.status)
        .send({ error: err.code, message: err.message, details: err.details });
    }
    if (err instanceof ZodError)
      return reply.status(400).send({ error: 'bad_request', message: 'Invalid input' });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500)
      return reply.status(status).send({ error: 'request_error', message: (err as Error).message });
    req.log.error({ err }, 'unhandled error');
    reportError(env, err, { url: req.url });
    return reply.status(500).send({ error: 'internal', message: 'Something went wrong' });
  });

  app.get('/api/health', async () => ({ ok: true }));
  registerRoutes(app, ctx);
  wsRoutes(app, ctx);
  await staticRoutes(app, ctx);
  return { app, ctx };
}
