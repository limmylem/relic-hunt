import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { gameConfig } from '@relic/shared';
import type { AppCtx } from '../../context';
import { cosmetics, userCosmetics } from '../../db/schema';
import { notFound } from '../../lib/errors';
import { mutate, parse, requireUser } from '../../lib/http';

/**
 * Cosmetics are earned (season wins, contributions) and, once monetisation is
 * switched on (M13), some can be bought at a price shown up front. They never
 * affect gameplay or the economy.
 */
export function cosmeticRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.get('/api/cosmetics', async (req) => {
    const user = requireUser(req);
    const mine = await ctx.db
      .select({
        id: cosmetics.id,
        name: cosmetics.name,
        kind: cosmetics.kind,
        description: cosmetics.description,
        oneOfOne: cosmetics.oneOfOne,
        equipped: userCosmetics.equipped,
        source: userCosmetics.source,
      })
      .from(userCosmetics)
      .innerJoin(cosmetics, eq(cosmetics.id, userCosmetics.cosmeticId))
      .where(eq(userCosmetics.userId, user.id));
    const shop = gameConfig.features.monetisation
      ? await ctx.db
          .select()
          .from(cosmetics)
          .where(and(eq(cosmetics.oneOfOne, false)))
      : [];
    return {
      mine,
      shop: shop.filter((c) => c.priceCents !== null),
      monetisation: gameConfig.features.monetisation,
    };
  });

  /** Equip one cosmetic per kind. */
  app.post('/api/cosmetics/:id/equip', async (req) => {
    const user = requireUser(req);
    const { id } = parse(z.object({ id: z.string().min(1).max(80) }), req.params);
    const { equipped } = parse(z.object({ equipped: z.boolean() }), req.body);
    return mutate(ctx, req, async (tx) => {
      const [row] = await tx
        .select({ kind: cosmetics.kind })
        .from(userCosmetics)
        .innerJoin(cosmetics, eq(cosmetics.id, userCosmetics.cosmeticId))
        .where(and(eq(userCosmetics.userId, user.id), eq(userCosmetics.cosmeticId, id)));
      if (!row) throw notFound('You do not own that cosmetic');
      if (equipped) {
        const sameKind = await tx
          .select({ id: cosmetics.id })
          .from(cosmetics)
          .where(eq(cosmetics.kind, row.kind));
        for (const c of sameKind)
          await tx
            .update(userCosmetics)
            .set({ equipped: false })
            .where(and(eq(userCosmetics.userId, user.id), eq(userCosmetics.cosmeticId, c.id)));
      }
      await tx
        .update(userCosmetics)
        .set({ equipped })
        .where(and(eq(userCosmetics.userId, user.id), eq(userCosmetics.cosmeticId, id)));
      return { ok: true };
    });
  });
}
