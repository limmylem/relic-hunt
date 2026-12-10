import { and, desc, eq, gt, lte } from 'drizzle-orm';
import { createRng, MINUTE_MS, HOUR_MS } from '@relic/engine';
import { gameConfig, RAW_RESOURCES, ROLES, ROLE_DEFS, type WorldEventKind } from '@relic/shared';
import type { DbOrTx, Tx } from '../../db/tx';
import { worldEvents } from '../../db/schema';
import { seasonDef, type SeasonRow } from '../seasons/service';

const ev = gameConfig.events;

/** Roll a random world event, seeded from the season seed and the hour index. */
export async function maybeRandomEvent(tx: Tx, season: SeasonRow, hourIndex: number, now: Date) {
  const rng = createRng(`${season.seed}:event:${hourIndex}`);
  if (!rng.chance(ev.randomChancePerHour)) return null;
  return createEvent(
    tx,
    season,
    rng.pick(['yield_boost', 'rare_rush', 'demand_surge'] as const),
    rng.next(),
    now,
  );
}

export async function createEvent(
  tx: Tx,
  season: SeasonRow,
  kind: WorldEventKind,
  roll: number,
  now: Date,
  startsAt?: Date,
) {
  const rng = createRng(`${season.seed}:event-detail:${now.getTime()}:${roll}`);
  const { def } = seasonDef(season);
  const role = rng.pick(ROLES);
  const roleName = ROLE_DEFS[role].name;
  const hours = rng.int(ev.durationHours.min, ev.durationHours.max);
  const lead = (ev.explorerEarlyMinutes * MINUTE_MS) / season.timeMultiplier;
  const start = startsAt ?? new Date(now.getTime() + lead);
  const end = new Date(start.getTime() + (hours * HOUR_MS) / season.timeMultiplier);
  let title: string;
  let description: string;
  let params: { items?: string[]; multiplier: number };
  if (kind === 'yield_boost') {
    const items = RAW_RESOURCES.filter((r) => r.role === role).map((r) => r.key);
    params = { items, multiplier: ev.yieldBoost };
    title = `Bountiful season for ${roleName}s`;
    description = `${roleName} gathering yields are up for ${hours} hours.`;
  } else if (kind === 'rare_rush') {
    const raw = rng.pick(RAW_RESOURCES);
    params = { items: [raw.key], multiplier: ev.rareRushMultiplier };
    title = `${raw.rareName} rush`;
    description = `Rare ${raw.name} finds are far more common for ${hours} hours.`;
  } else {
    const intermediates = def.items.filter((i) => i.tier === 2);
    const items = rng.sample(intermediates, 2).map((i) => i.key);
    params = { items, multiplier: ev.demandSurgeNpcMultiplier };
    title = 'Merchants are hungry';
    description = `NPC traders pay more for ${items.map((k) => def.items.find((i) => i.key === k)!.name).join(' and ')} for ${hours} hours.`;
  }
  const [row] = await tx
    .insert(worldEvents)
    .values({
      seasonId: season.id,
      kind,
      title,
      description,
      params,
      announceAt: start,
      startsAt: start,
      endsAt: end,
      createdAt: now,
    })
    .returning();
  return row!;
}

/** Events visible to a viewer: public ones once announced; explorers see them early. */
export async function visibleEvents(
  db: DbOrTx,
  seasonId: string,
  now: Date,
  explorer: boolean,
  multiplier: number,
) {
  const early = explorer ? (ev.explorerEarlyMinutes * MINUTE_MS) / multiplier : 0;
  const rows = await db
    .select()
    .from(worldEvents)
    .where(
      and(
        eq(worldEvents.seasonId, seasonId),
        lte(worldEvents.announceAt, new Date(now.getTime() + early)),
        gt(worldEvents.endsAt, new Date(now.getTime() - 7 * 24 * HOUR_MS)),
      ),
    )
    .orderBy(desc(worldEvents.startsAt))
    .limit(50);
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    description: r.description,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    active: r.startsAt <= now && r.endsAt > now,
    upcoming: r.startsAt > now,
    earlyIntel: r.announceAt > now,
  }));
}
