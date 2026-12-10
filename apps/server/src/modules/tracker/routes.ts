import type { FastifyInstance } from 'fastify';
import type { AppCtx } from '../../context';
import { currentSeason } from '../seasons/service';
import { trackerData } from './service';

export function trackerRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.get('/api/public/tracker', async (_req, reply) => {
    reply.header('cache-control', 'public, max-age=5');
    const season = await currentSeason(ctx.db);
    return season
      ? trackerData(ctx.db, season.id)
      : { players: [], guilds: [], componentsCrafted: 0 };
  });
}
