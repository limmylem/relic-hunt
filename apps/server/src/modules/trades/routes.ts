import type { FastifyInstance } from 'fastify';
import { createTradeBody, giftBody, idParams } from '@relic/shared';
import type { AppCtx } from '../../context';
import { clock } from '../../lib/clock';
import { mutate, parse, requireUser } from '../../lib/http';
import { findPlayer, lockPlayerCtx } from '../players/context';
import { acceptTrade, closeTrade, createTrade, giftItem, listTrades } from './service';
import { players } from '../../db/schema';
import { eq } from 'drizzle-orm';

export function tradeRoutes(app: FastifyInstance, ctx: AppCtx): void {
  const notifyPlayer = async (playerId: string) => {
    const [p] = await ctx.db
      .select({ userId: players.userId })
      .from(players)
      .where(eq(players.id, playerId));
    if (p) ctx.hub.toUser(p.userId, { type: 'trade' });
  };

  app.get('/api/trades', async (req) => {
    const { player } = await findPlayer(ctx.db, requireUser(req).id);
    return { trades: player ? await listTrades(ctx.db, player.id) : [] };
  });

  app.post('/api/trades', async (req) => {
    const body = parse(createTradeBody, req.body);
    const user = requireUser(req);
    return mutate(ctx, req, async (tx, after) => {
      const pc = await lockPlayerCtx(tx, user.id);
      const { trade, toUserId } = await createTrade(tx, pc, user, body, clock.now());
      after(() => ctx.hub.toUser(toUserId, { type: 'trade' }));
      return { tradeId: trade.id };
    });
  });

  app.post('/api/trades/:id/accept', async (req) => {
    const { id } = parse(idParams, req.params);
    const user = requireUser(req);
    return mutate(ctx, req, async (tx, after) => {
      const pc = await lockPlayerCtx(tx, user.id);
      const { proposerUserId } = await acceptTrade(tx, pc, user, id, clock.now());
      after(() => {
        ctx.hub.toUser(proposerUserId, { type: 'trade' });
        ctx.hub.broadcast({ type: 'tracker' });
      });
      return { ok: true };
    });
  });

  for (const action of ['cancel', 'decline'] as const) {
    app.post(`/api/trades/:id/${action}`, async (req) => {
      const { id } = parse(idParams, req.params);
      const user = requireUser(req);
      return mutate(ctx, req, async (tx, after) => {
        const pc = await lockPlayerCtx(tx, user.id);
        const trade = await closeTrade(tx, pc.season, id, clock.now(), {
          playerId: pc.player.id,
          status: action === 'cancel' ? 'cancelled' : 'declined',
        });
        after(() => void notifyPlayer(action === 'cancel' ? trade.toPlayerId : trade.fromPlayerId));
        return { ok: true };
      });
    });
  }

  app.post('/api/gifts', async (req) => {
    const body = parse(giftBody, req.body);
    const user = requireUser(req);
    return mutate(ctx, req, async (tx, after) => {
      const pc = await lockPlayerCtx(tx, user.id);
      const { toUserId } = await giftItem(tx, pc, user, body, clock.now());
      after(() => {
        ctx.hub.toUser(toUserId, { type: 'gift' });
        ctx.hub.broadcast({ type: 'tracker' });
      });
      return { ok: true };
    });
  });
}
