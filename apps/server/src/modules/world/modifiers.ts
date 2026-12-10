import { and, eq, gt, lte } from 'drizzle-orm';
import type { YieldModifiers } from '@relic/engine';
import { gameConfig } from '@relic/shared';
import type { DbOrTx } from '../../db/tx';
import { worldEvents } from '../../db/schema';
import type { SeasonRow } from '../seasons/service';

export async function activeEvents(db: DbOrTx, seasonId: string, now: Date) {
  return db
    .select()
    .from(worldEvents)
    .where(
      and(
        eq(worldEvents.seasonId, seasonId),
        lte(worldEvents.startsAt, now),
        gt(worldEvents.endsAt, now),
      ),
    );
}

const applies = (items: string[] | undefined, key: string) =>
  !items || items.length === 0 || items.includes(key);

/** Yield and rare multipliers for gathering `raw` right now (events + anti-stall). */
export async function gatherModifiers(
  db: DbOrTx,
  season: SeasonRow,
  now: Date,
  raw: string,
): Promise<YieldModifiers> {
  const tier = season.antiStallTier;
  let yieldMultiplier = 1 + tier * gameConfig.antiStall.yieldMultiplierPerTier;
  let rareMultiplier = 1 + tier * gameConfig.antiStall.rareMultiplierPerTier;
  for (const ev of await activeEvents(db, season.id, now)) {
    if (!applies(ev.params.items, raw)) continue;
    if (ev.kind === 'yield_boost') yieldMultiplier *= ev.params.multiplier;
    if (ev.kind === 'rare_rush') rareMultiplier *= ev.params.multiplier;
  }
  return { yieldMultiplier, rareMultiplier };
}

/** NPC demand multiplier for an item (demand surge events). */
export async function npcDemand(
  db: DbOrTx,
  season: SeasonRow,
  now: Date,
  item: string,
): Promise<number> {
  let d = 1;
  for (const ev of await activeEvents(db, season.id, now)) {
    if (ev.kind === 'demand_surge' && applies(ev.params.items, item)) d *= ev.params.multiplier;
  }
  return d;
}
