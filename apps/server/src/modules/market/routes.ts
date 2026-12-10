import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { idParams, itemKeySchema, npcTradeBody, orderBody } from '@relic/shared';
import type { AppCtx } from '../../context';
import { clock } from '../../lib/clock';
import { conflict } from '../../lib/errors';
import { mutate, parse, requireUser } from '../../lib/http';
import { findPlayer, lockPlayerCtx } from '../players/context';
import {
  assertMarketAccess,
  bookView,
  cancelOrder,
  marketSummary,
  myOrders,
  npcQuoteFor,
  npcTrade,
  placeOrder,
  priceHistory,
} from './service';
import { players } from '../../db/schema';
import { inArray } from 'drizzle-orm';

const itemParams = z.object({ item: itemKeySchema });

export function marketRoutes(app: FastifyInstance, ctx: AppCtx): void {
  const load = async (req: FastifyRequest) => {
    const { season, player } = await findPlayer(ctx.db, requireUser(req).id);
    if (!season) throw conflict('No season');
    return { season, player };
  };

  app.get('/api/market', async (req) => {
    const { season, player } = await load(req);
    return {
      summary: await marketSummary(ctx.db, season.id),
      myOrders: player ? await myOrders(ctx.db, player.id) : [],
    };
  });

  app.get('/api/market/:item', async (req) => {
    const { item } = parse(itemParams, req.params);
    const { season } = await load(req);
    const now = clock.now();
    return {
      book: await bookView(ctx.db, season.id, item),
      history: await priceHistory(ctx.db, season.id, item),
      npc: await npcQuoteFor(ctx.db, season, item, now),
    };
  });

  const notifyMakers = (makers: string[]) => async () => {
    if (makers.length === 0) return;
    const rows = await ctx.db
      .select({ userId: players.userId })
      .from(players)
      .where(inArray(players.id, makers));
    for (const r of rows) ctx.hub.toUser(r.userId, { type: 'market_fill' });
  };

  app.post('/api/market/orders', async (req) => {
    const body = parse(orderBody, req.body);
    const user = requireUser(req);
    const now = clock.now();
    assertMarketAccess(user, now);
    return mutate(ctx, req, async (tx, after) => {
      const pc = await lockPlayerCtx(tx, user.id);
      const res = await placeOrder(tx, pc, body, now);
      after(() => {
        ctx.hub.broadcast({ type: 'market', data: { itemKey: body.itemKey } });
        void notifyMakers(res.makers)();
      });
      return res;
    });
  });

  app.delete('/api/market/orders/:id', async (req) => {
    const { id } = parse(idParams, req.params);
    const user = requireUser(req);
    return mutate(ctx, req, async (tx, after) => {
      const pc = await lockPlayerCtx(tx, user.id);
      const order = await cancelOrder(tx, pc.season, pc.player.id, id, clock.now());
      after(() => ctx.hub.broadcast({ type: 'market', data: { itemKey: order.itemKey } }));
      return { ok: true };
    });
  });

  app.post('/api/market/npc', async (req) => {
    const body = parse(npcTradeBody, req.body);
    const user = requireUser(req);
    const now = clock.now();
    assertMarketAccess(user, now);
    return mutate(ctx, req, async (tx) => {
      const pc = await lockPlayerCtx(tx, user.id);
      return npcTrade(tx, pc, body, now);
    });
  });
}
