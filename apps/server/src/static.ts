import type { FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import type { AppCtx } from './context';
import { injectMeta } from './modules/public/og';

/** Serve the built SPA in production, with server-injected Open Graph tags. */
export async function staticRoutes(app: FastifyInstance, ctx: AppCtx): Promise<void> {
  const dir = ctx.env.WEB_DIST;
  if (!dir || !fs.existsSync(path.join(dir, 'index.html'))) return;
  const indexHtml = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  await app.register(fastifyStatic, { root: dir, wildcard: false, index: false });
  app.setNotFoundHandler(async (req, reply) => {
    if (req.url.startsWith('/api/') || req.url.startsWith('/ws')) {
      return reply.status(404).send({ error: 'not_found', message: 'Not found' });
    }
    const html = await injectMeta(ctx, req.url, indexHtml);
    return reply.type('text/html').send(html);
  });
}
