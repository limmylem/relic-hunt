import type { FastifyInstance } from 'fastify';
import type { AppCtx } from './context';
import { adminSeasonRoutes } from './modules/admin/season-routes';
import { moderationRoutes } from './modules/admin/moderation-routes';
import { authRoutes } from './modules/auth/routes';
import { cosmeticRoutes } from './modules/cosmetics/routes';
import { guildRoutes } from './modules/guilds/routes';
import { marketRoutes } from './modules/market/routes';
import { playerRoutes } from './modules/players/routes';
import { publicRoutes } from './modules/public/routes';
import { ritualRoutes } from './modules/ritual/routes';
import { trackerRoutes } from './modules/tracker/routes';
import { tradeRoutes } from './modules/trades/routes';

export function registerRoutes(app: FastifyInstance, ctx: AppCtx): void {
  authRoutes(app, ctx);
  playerRoutes(app, ctx);
  marketRoutes(app, ctx);
  tradeRoutes(app, ctx);
  guildRoutes(app, ctx);
  ritualRoutes(app, ctx);
  trackerRoutes(app, ctx);
  publicRoutes(app, ctx);
  cosmeticRoutes(app, ctx);
  moderationRoutes(app, ctx);
  adminSeasonRoutes(app, ctx);
}
