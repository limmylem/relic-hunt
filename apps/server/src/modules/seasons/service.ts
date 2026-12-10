import { desc, eq, inArray, sql } from 'drizzle-orm';
import { generateSeason, indexSeason, type SeasonIndex } from '@relic/engine';
import { gameConfig, type SeasonDefinition, type SeasonStatus } from '@relic/shared';
import type { DbOrTx, Tx } from '../../db/tx';
import { itemTypes, npcState, recipes, seasons } from '../../db/schema';
import { clock } from '../../lib/clock';
import { conflict, notFound } from '../../lib/errors';
import { randomToken } from '../../lib/hash';

export type SeasonRow = typeof seasons.$inferSelect;

/** Season definitions are immutable once created, so cache them forever. */
const defCache = new Map<string, { def: SeasonDefinition; idx: SeasonIndex }>();

export function seasonDef(season: Pick<SeasonRow, 'id' | 'definition'>): {
  def: SeasonDefinition;
  idx: SeasonIndex;
} {
  let hit = defCache.get(season.id);
  if (!hit) {
    hit = { def: season.definition, idx: indexSeason(season.definition) };
    defCache.set(season.id, hit);
  }
  return hit;
}

const ACTIVE: SeasonStatus[] = ['registration', 'live', 'ritual', 'paused'];

/** The season players interact with right now, or the next/last one. */
export async function currentSeason(db: DbOrTx): Promise<SeasonRow | null> {
  const [active] = await db
    .select()
    .from(seasons)
    .where(inArray(seasons.status, ACTIVE))
    .orderBy(desc(seasons.number))
    .limit(1);
  if (active) return active;
  const [scheduled] = await db
    .select()
    .from(seasons)
    .where(eq(seasons.status, 'scheduled'))
    .orderBy(seasons.startsAt)
    .limit(1);
  if (scheduled) return scheduled;
  const [last] = await db.select().from(seasons).orderBy(desc(seasons.number)).limit(1);
  return last ?? null;
}

export async function getSeason(db: DbOrTx, id: string): Promise<SeasonRow> {
  const [row] = await db.select().from(seasons).where(eq(seasons.id, id));
  if (!row) throw notFound('Season not found');
  return row;
}

/** Lock the season row. Use in every gameplay mutation to serialise with pause/end. */
export async function lockSeason(tx: Tx, id: string): Promise<SeasonRow> {
  const [row] = await tx.select().from(seasons).where(eq(seasons.id, id)).for('share');
  if (!row) throw notFound('Season not found');
  return row;
}

export function assertPlayable(season: SeasonRow): void {
  if (season.status === 'paused') throw conflict('The season is paused');
  if (season.status !== 'live' && season.status !== 'ritual')
    throw conflict('The season is not live');
}

export function assertJoinable(season: SeasonRow): void {
  if (!['registration', 'live', 'ritual'].includes(season.status))
    throw conflict('Registration is closed');
}

export interface CreateSeasonOpts {
  name?: string;
  seed?: string;
  registrationAt?: Date;
  startsAt: Date;
  timeMultiplier?: number;
  isMini?: boolean;
}

export async function createSeason(tx: Tx, opts: CreateSeasonOpts): Promise<SeasonRow> {
  const seed = opts.seed ?? randomToken(16);
  const def = generateSeason(seed, gameConfig);
  const [{ next } = { next: 1 }] = await tx
    .select({ next: sql<number>`coalesce(max(${seasons.number}), 0)::int + 1` })
    .from(seasons);
  const now = clock.now();
  const registrationAt = opts.registrationAt ?? now;
  const status: SeasonStatus =
    opts.startsAt <= now ? 'live' : registrationAt <= now ? 'registration' : 'scheduled';
  const [row] = await tx
    .insert(seasons)
    .values({
      number: next,
      name: opts.name ?? `Season ${next}: ${def.relic.name}`,
      seed,
      status,
      timeMultiplier: opts.timeMultiplier ?? 1,
      isMini: opts.isMini ?? false,
      registrationAt,
      startsAt: opts.startsAt,
      liveAt: status === 'live' ? now : null,
      definition: def,
      difficulty: def.difficulty,
    })
    .returning();
  const season = row!;
  await tx.insert(itemTypes).values(def.items.map((i) => ({ ...i, seasonId: season.id })));
  await tx.insert(recipes).values(def.recipes.map((r) => ({ ...r, seasonId: season.id })));
  const npcItems = def.items.filter((i) => (i.tier === 1 && !i.rare) || i.tier === 2);
  await tx.insert(npcState).values(npcItems.map((i) => ({ seasonId: season.id, itemKey: i.key })));
  return season;
}

/** Public view of a season. Never includes the seed or the full graph. */
export function publicSeason(s: SeasonRow) {
  const { def, idx } = seasonDef(s);
  return {
    id: s.id,
    number: s.number,
    name: s.name,
    status: s.status as SeasonStatus,
    theme: def.theme,
    timeMultiplier: s.timeMultiplier,
    isMini: s.isMini,
    registrationAt: s.registrationAt,
    startsAt: s.startsAt,
    liveAt: s.liveAt,
    endedAt: s.endedAt,
    relic: {
      name: def.relic.name,
      components: def.relic.components.map((k) => ({
        key: k,
        name: idx.items.get(k)!.name,
        role: idx.items.get(k)!.role,
      })),
    },
    antiStallTier: s.antiStallTier,
    pausedReason: s.pausedReason,
  };
}

export const daysSinceLive = (s: SeasonRow, now: Date): number =>
  s.liveAt ? ((now.getTime() - s.liveAt.getTime()) * s.timeMultiplier) / 86_400_000 : 0;

export { gameConfig };
