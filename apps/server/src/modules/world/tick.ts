import { and, eq, lte } from 'drizzle-orm';
import { gameConfig } from '@relic/shared';
import type { AppCtx } from '../../context';
import { seasonMilestones, seasons, worldEvents } from '../../db/schema';
import { systemTx } from '../../lib/http';
import { daysSinceLive, type SeasonRow } from '../seasons/service';
import { pickHiddenRecipe, publishAutoClue, publishDueClues } from './clues';
import { postDiscord } from './discord';
import { maybeRandomEvent } from './events';

const gameHoursSince = (season: SeasonRow, from: Date | null, now: Date) =>
  from ? ((now.getTime() - from.getTime()) * season.timeMultiplier) / 3_600_000 : Infinity;

/**
 * World tick: publish due clues, announce events, roll random events, release
 * auto clues and apply anti-stall tiers. Each part is idempotent.
 */
export async function worldTick(ctx: AppCtx, season: SeasonRow, now: Date): Promise<void> {
  const announcements: string[] = [];

  await systemTx(ctx, async (tx, after) => {
    const [s] = await tx.select().from(seasons).where(eq(seasons.id, season.id)).for('update');
    if (!s || (s.status !== 'live' && s.status !== 'ritual')) return;

    for (const c of await publishDueClues(tx, s, now))
      announcements.push(`🔎 **${c.title}**: ${c.body}`);

    // Events reaching their public announce time.
    const due = await tx
      .update(worldEvents)
      .set({ announced: true })
      .where(
        and(
          eq(worldEvents.seasonId, s.id),
          eq(worldEvents.announced, false),
          lte(worldEvents.announceAt, now),
        ),
      )
      .returning();
    for (const e of due) announcements.push(`🌍 **${e.title}**: ${e.description}`);

    // Random events: one roll per elapsed game hour.
    if (s.liveAt) {
      const hourIndex = Math.floor(gameHoursSince(s, s.liveAt, now));
      const lastIndex = s.lastEventRollAt
        ? Math.floor(gameHoursSince(s, s.liveAt, s.lastEventRollAt))
        : -1;
      if (hourIndex > lastIndex) {
        await maybeRandomEvent(tx, s, hourIndex, now);
        await tx.update(seasons).set({ lastEventRollAt: now }).where(eq(seasons.id, s.id));
      }
    }

    // Auto clue every N game hours.
    if (gameHoursSince(s, s.lastAutoClueAt ?? s.liveAt, now) >= gameConfig.clues.autoEveryHours) {
      const recipe = await pickHiddenRecipe(tx, s, `auto:${now.getTime()}`);
      if (recipe) {
        const c = await publishAutoClue(tx, s, recipe, now);
        announcements.push(`🔎 **${c.title}**: ${c.body}`);
      }
      await tx.update(seasons).set({ lastAutoClueAt: now }).where(eq(seasons.id, s.id));
    }

    // Anti-stall tiers.
    const days = daysSinceLive(s, now);
    const tier = gameConfig.antiStall.dayThresholds.filter((d) => days >= d).length;
    if (tier > s.antiStallTier) {
      await tx.update(seasons).set({ antiStallTier: tier }).where(eq(seasons.id, s.id));
      const title = `The world stirs (tier ${tier}): yields and rare finds are rising`;
      await tx
        .insert(seasonMilestones)
        .values({ seasonId: s.id, kind: 'anti_stall', title, data: { tier }, createdAt: now });
      announcements.push(`⏳ ${title}`);
      for (let i = 0; i < gameConfig.antiStall.cluesPerTier; i++) {
        const recipe = await pickHiddenRecipe(tx, s, `stall:${tier}:${i}`);
        if (!recipe) break;
        const c = await publishAutoClue(tx, s, recipe, now);
        announcements.push(`🔎 **${c.title}**: ${c.body}`);
      }
    }
    if (announcements.length > 0) after(() => ctx.hub.broadcast({ type: 'feed' }));
  });

  for (const a of announcements) await postDiscord(ctx.env, ctx.log, a);
}
