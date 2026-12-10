import type { FastifyInstance } from 'fastify';
import type { AppCtx } from './context';
import { authRoutes } from './modules/auth/routes';
import { marketRoutes } from './modules/market/routes';
import { playerRoutes } from './modules/players/routes';
import { tradeRoutes } from './modules/trades/routes';

export function registerRoutes(app: FastifyInstance, ctx: AppCtx): void {
  authRoutes(app, ctx);
  playerRoutes(app, ctx);
  marketRoutes(app, ctx);
  tradeRoutes(app, ctx);
}
