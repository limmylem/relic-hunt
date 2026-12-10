import type { FastifyInstance } from 'fastify';
import { and, eq, gt, isNotNull } from 'drizzle-orm';
import { createRng } from '@relic/engine';
import { gameConfig } from '@relic/shared';
import type { AppCtx } from '../../context';
import { clues } from '../../db/schema';
import { clock } from '../../lib/clock';
import { conflict, forbidden } from '../../lib/errors';
import { mutate, requireUser } from '../../lib/http';
import { spendEnergy } from '@relic/engine';
import { energyStateOf, findPlayer, lockPlayerCtx, saveEnergy } from '../players/context';
import { seasonDef } from '../seasons/service';
import { clueText, pickHiddenRecipe, publicClues } from '../world/clues';
import { visibleEvents } from '../world/events';
import { activeRitual, startRitual } from './service';
import { seasonMilestones } from '../../db/schema';
import { desc } from 'drizzle-orm';

export function ritualRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.post('/api/ritual/start', async (req) => {
    const user = requireUser(req);
    const { season } = await findPlayer(ctx.db, user.id);
    if (!season) throw conflict('No season');
    return mutate(ctx, req, async (tx, after) => {
      const ritual = await startRitual(tx, season.id, user.id, clock.now());
      after(() => {
        ctx.hub.broadcast({ type: 'season' });
        ctx.hub.broadcast({ type: 'ritual', data: { completesAt: ritual.completesAt } });
        ctx.hub.broadcast({ type: 'milestone' });
      });
      return { ritualId: ritual.id, completesAt: ritual.completesAt };
    });
  });

  /** Signed-in feed: public clues + your private hints + events (early for explorers). */
  app.get('/api/feed', async (req) => {
    const user = requireUser(req);
    const { season, player } = await findPlayer(ctx.db, user.id);
    if (!season) return { clues: [], events: [], milestones: [], ritual: null };
    const now = clock.now();
    return {
      clues: await publicClues(ctx.db, season.id, player?.id ?? null),
      events: await visibleEvents(
        ctx.db,
        season.id,
        now,
        player?.role === 'explorer',
        season.timeMultiplier,
      ),
      milestones: await ctx.db
        .select()
        .from(seasonMilestones)
        .where(eq(seasonMilestones.seasonId, season.id))
        .orderBy(desc(seasonMilestones.createdAt))
        .limit(50),
      ritual: await activeRitual(ctx.db, season.id),
    };
  });

  /** Explorer perk: spend energy for a private hint revealing a hidden recipe. */
  app.post('/api/clues/hint', async (req) => {
    const user = requireUser(req);
    return mutate(ctx, req, async (tx) => {
      const pc = await lockPlayerCtx(tx, user.id);
      if (pc.role !== 'explorer') throw forbidden('Only Explorers can seek hints');
      const now = clock.now();
      const cooldownMs =
        (gameConfig.clues.explorerHintCooldownHours * 3_600_000) / pc.season.timeMultiplier;
      const [recent] = await tx
        .select()
        .from(clues)
        .where(
          and(
            eq(clues.playerId, pc.player.id),
            isNotNull(clues.publishedAt),
            gt(clues.publishedAt, new Date(now.getTime() - cooldownMs)),
          ),
        );
      if (recent) throw conflict('You must rest before seeking another hint');
      const mine = await tx
        .select({ r: clues.revealsRecipe })
        .from(clues)
        .where(eq(clues.playerId, pc.player.id));
      const recipe = await pickHiddenRecipe(
        tx,
        pc.season,
        `hint:${pc.player.id}:${mine.length}:${createRng(String(now.getTime())).int(0, 1e6)}`,
        new Set(mine.map((m) => m.r!).filter(Boolean)),
      );
      if (!recipe) throw conflict('There is nothing left to discover');
      const spent = spendEnergy(
        energyStateOf(pc.player),
        gameConfig.clues.explorerHintEnergy,
        now,
        pc.season.timeMultiplier,
        gameConfig,
      );
      if (!spent) throw conflict('Not enough energy');
      await saveEnergy(tx, pc.player.id, spent);
      const text = clueText(seasonDef(pc.season).idx, recipe);
      await tx
        .insert(clues)
        .values({
          seasonId: pc.season.id,
          kind: 'hint',
          ...text,
          revealsRecipe: recipe.output,
          playerId: pc.player.id,
          publishAt: now,
          publishedAt: now,
        });
      return text;
    });
  });
}
