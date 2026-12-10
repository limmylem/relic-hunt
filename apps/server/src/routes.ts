import type { FastifyInstance } from 'fastify';
import type { AppCtx } from './context';
import { authRoutes } from './modules/auth/routes';
import { playerRoutes } from './modules/players/routes';

export function registerRoutes(app: FastifyInstance, ctx: AppCtx): void {
  authRoutes(app, ctx);
  playerRoutes(app, ctx);
}
