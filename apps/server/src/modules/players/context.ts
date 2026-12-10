import { and, eq } from 'drizzle-orm';
import type { SeasonIndex } from '@relic/engine';
import type { EnergyState } from '@relic/engine';
import type { Role, SeasonDefinition } from '@relic/shared';
import type { DbOrTx, Tx } from '../../db/tx';
import { players } from '../../db/schema';
import { conflict, notFound } from '../../lib/errors';
import {
  assertPlayable,
  currentSeason,
  lockSeason,
  seasonDef,
  type SeasonRow,
} from '../seasons/service';

export type PlayerRow = typeof players.$inferSelect;

export interface PlayerCtx {
  season: SeasonRow;
  def: SeasonDefinition;
  idx: SeasonIndex;
  player: PlayerRow;
  role: Role;
}

/** Read-only: the user's player in the current season (or null). */
export async function findPlayer(
  db: DbOrTx,
  userId: string,
): Promise<{ season: SeasonRow | null; player: PlayerRow | null }> {
  const season = await currentSeason(db);
  if (!season) return { season: null, player: null };
  const [player] = await db
    .select()
    .from(players)
    .where(and(eq(players.userId, userId), eq(players.seasonId, season.id)));
  return { season, player: player ?? null };
}

/**
 * For gameplay mutations: share-lock the current season (so pause/end waits
 * for us), lock the player row, and require the season to be playable.
 */
export async function lockPlayerCtx(
  tx: Tx,
  userId: string,
  opts: { playable?: boolean } = {},
): Promise<PlayerCtx> {
  const current = await currentSeason(tx);
  if (!current) throw notFound('No season is running');
  const season = await lockSeason(tx, current.id);
  if (opts.playable !== false) assertPlayable(season);
  const [player] = await tx
    .select()
    .from(players)
    .where(and(eq(players.userId, userId), eq(players.seasonId, season.id)))
    .for('update');
  if (!player) throw conflict('Join the season first');
  const { def, idx } = seasonDef(season);
  return { season, def, idx, player, role: player.role as Role };
}

export async function lockPlayerById(tx: Tx, playerId: string): Promise<PlayerRow> {
  const [p] = await tx.select().from(players).where(eq(players.id, playerId)).for('update');
  if (!p) throw notFound('Player not found');
  return p;
}

export function energyStateOf(p: PlayerRow): EnergyState {
  return {
    energy: p.energy,
    updatedAt: p.energyUpdatedAt,
    bonusGranted: p.bonusGranted,
    bonusSpent: p.bonusSpent,
    joinedAt: p.joinedAt,
  };
}

export async function saveEnergy(tx: Tx, playerId: string, s: EnergyState): Promise<void> {
  await tx
    .update(players)
    .set({ energy: s.energy, energyUpdatedAt: s.updatedAt, bonusSpent: s.bonusSpent })
    .where(eq(players.id, playerId));
}
