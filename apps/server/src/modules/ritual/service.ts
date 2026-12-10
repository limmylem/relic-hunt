import { and, eq, inArray, sql } from 'drizzle-orm';
import { conditionAt, isUsable, realMs, spendEnergy } from '@relic/engine';
import { gameConfig, GOLD, type Role } from '@relic/shared';
import type { DbOrTx, Tx } from '../../db/tx';
import {
  achievements,
  cosmetics,
  guilds,
  hallOfFame,
  itemInstances,
  players,
  rituals,
  seasonMilestones,
  seasonResults,
  seasons,
  userCosmetics,
  users,
} from '../../db/schema';
import { holder, playerIdOf } from '../../ledger/holders';
import { ledgerCtx, mintInstance, moveInstance, moveStack } from '../../ledger/ledger';
import { conflict, notFound } from '../../lib/errors';
import { energyStateOf, saveEnergy } from '../players/context';
import { createSeason, seasonDef, type SeasonRow } from '../seasons/service';
import { trackerData } from '../tracker/service';

/** Lock the current season FOR UPDATE (rituals and endings are exclusive). */
async function lockSeasonExclusive(tx: Tx, seasonId: string): Promise<SeasonRow> {
  const [s] = await tx.select().from(seasons).where(eq(seasons.id, seasonId)).for('update');
  if (!s) throw notFound('Season not found');
  return s;
}

export async function startRitual(tx: Tx, seasonId: string, userId: string, now: Date) {
  const season = await lockSeasonExclusive(tx, seasonId);
  if (season.status === 'ritual') throw conflict('A ritual is already under way');
  if (season.status !== 'live') throw conflict('The season is not live');
  const [player] = await tx
    .select()
    .from(players)
    .where(and(eq(players.userId, userId), eq(players.seasonId, seasonId)))
    .for('update');
  if (!player) throw conflict('Join the season first');
  const { def, idx } = seasonDef(season);

  const held = await tx
    .select()
    .from(itemInstances)
    .where(
      and(
        eq(itemInstances.seasonId, seasonId),
        eq(itemInstances.holder, holder.player(player.id)),
        inArray(itemInstances.itemKey, def.relic.components),
      ),
    )
    .for('update');
  const chosen = new Map<string, (typeof held)[number] & { cond: number }>();
  for (const inst of held) {
    const cond = conditionAt(
      inst.condition,
      inst.conditionUpdatedAt,
      now,
      season.timeMultiplier,
      gameConfig,
    );
    if (!isUsable(cond, gameConfig)) continue;
    const best = chosen.get(inst.itemKey);
    if (!best || cond > best.cond) chosen.set(inst.itemKey, { ...inst, cond });
  }
  const missing = def.relic.components.filter((c) => !chosen.has(c));
  if (missing.length > 0) {
    throw conflict(`You still need: ${missing.map((m) => idx.items.get(m)!.name).join(', ')}`, {
      missing,
    });
  }

  const spent = spendEnergy(
    energyStateOf(player),
    gameConfig.economy.sinks.altarEnergy,
    now,
    season.timeMultiplier,
    gameConfig,
  );
  if (!spent) throw conflict(`The ritual needs ${gameConfig.economy.sinks.altarEnergy} energy`);
  await saveEnergy(tx, player.id, spent);

  const completesAt = new Date(
    now.getTime() + realMs(gameConfig.season.ritualMinutes, season.timeMultiplier),
  );
  const [ritual] = await tx
    .insert(rituals)
    .values({ seasonId, playerId: player.id, startedAt: now, completesAt })
    .returning();
  const lctx = ledgerCtx(seasonId, 'ritual_lock', now, season.timeMultiplier, {
    type: 'ritual',
    id: ritual!.id,
  });
  await moveStack(tx, lctx, {
    from: holder.player(player.id),
    to: holder.burn,
    item: GOLD,
    qty: gameConfig.economy.sinks.altarGold,
  });
  for (const inst of [...chosen.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    await moveInstance(tx, lctx, {
      instanceId: inst.id,
      from: holder.player(player.id),
      to: holder.ritualEscrow(ritual!.id),
    });
  }
  await tx.update(seasons).set({ status: 'ritual' }).where(eq(seasons.id, seasonId));
  const [u] = await tx.select().from(users).where(eq(users.id, userId));
  await tx.insert(seasonMilestones).values({
    seasonId,
    kind: 'ritual_started',
    playerId: player.id,
    guildId: player.guildId,
    title: `${u!.anonymousOnTracker ? 'A hidden contender' : u!.displayName} has begun the ritual at the Altar`,
    data: { ritualId: ritual!.id, completesAt: completesAt.toISOString() },
    createdAt: now,
  });
  return ritual!;
}

export interface Contributor {
  userId: string;
  playerId: string;
  name: string;
  role: string;
  items: string[];
}

/** Complete a due ritual: mint the Relic, end the season, record the winners. */
export async function completeRitualIfDue(
  tx: Tx,
  seasonId: string,
  now: Date,
): Promise<{ completed: boolean; nextSeasonId?: string }> {
  const season = await lockSeasonExclusive(tx, seasonId);
  if (season.status !== 'ritual') return { completed: false };
  const [ritual] = await tx
    .select()
    .from(rituals)
    .where(and(eq(rituals.seasonId, seasonId), eq(rituals.status, 'active')))
    .for('update');
  if (!ritual || ritual.completesAt > now) return { completed: false };
  const { def } = seasonDef(season);
  const at = ritual.completesAt;

  const lctx = ledgerCtx(seasonId, 'relic_ritual', at, season.timeMultiplier, {
    type: 'ritual',
    id: ritual.id,
  });
  const comps = await tx
    .select()
    .from(itemInstances)
    .where(eq(itemInstances.holder, holder.ritualEscrow(ritual.id)));
  for (const c of comps.sort((a, b) => a.id.localeCompare(b.id))) {
    await moveInstance(tx, lctx, {
      instanceId: c.id,
      from: holder.ritualEscrow(ritual.id),
      to: holder.craft,
    });
  }
  const relicId = await mintInstance(tx, lctx, {
    item: def.relic.key,
    to: holder.player(ritual.playerId),
    craftedByPlayerId: ritual.playerId,
  });
  await tx
    .update(rituals)
    .set({ status: 'completed', relicInstanceId: relicId })
    .where(eq(rituals.id, ritual.id));

  // Contributors: crafters and every player who held a component that went in.
  const contribution = new Map<string, Set<string>>();
  for (const c of comps) {
    const ids = new Set<string>();
    if (c.craftedByPlayerId) ids.add(c.craftedByPlayerId);
    for (const step of c.provenance) {
      const pid = playerIdOf(step.holder);
      if (pid) ids.add(pid);
    }
    for (const pid of ids) {
      if (!contribution.has(pid)) contribution.set(pid, new Set());
      contribution.get(pid)!.add(c.itemKey);
    }
  }
  const people = contribution.size
    ? await tx
        .select({
          playerId: players.id,
          userId: users.id,
          name: users.displayName,
          role: players.role,
          guildName: guilds.name,
        })
        .from(players)
        .innerJoin(users, eq(users.id, players.userId))
        .leftJoin(guilds, eq(guilds.id, players.guildId))
        .where(inArray(players.id, [...contribution.keys()]))
    : [];
  const winner = people.find((p) => p.playerId === ritual.playerId)!;
  const contributors: Contributor[] = people.map((p) => ({
    userId: p.userId,
    playerId: p.playerId,
    name: p.name,
    role: p.role,
    items: [...contribution.get(p.playerId)!],
  }));

  await finishSeason(tx, season, at, {
    winner: winner
      ? {
          playerId: winner.playerId,
          userId: winner.userId,
          name: winner.name,
          role: winner.role as Role,
          guildName: winner.guildName,
        }
      : null,
    contributors,
  });
  await tx.insert(seasonMilestones).values({
    seasonId,
    kind: 'season_won',
    playerId: ritual.playerId,
    title: `${winner?.name ?? 'Someone'} crafted ${def.relic.name}. The season is over.`,
    data: { relicId },
    createdAt: at,
  });
  const next = await scheduleNextSeason(tx, season, at);
  return { completed: true, nextSeasonId: next?.id };
}

/** Freeze standings, write results, hall of fame, cosmetics and achievements. */
export async function finishSeason(
  tx: Tx,
  season: SeasonRow,
  at: Date,
  outcome: {
    winner: {
      playerId: string;
      userId: string;
      name: string;
      role: Role;
      guildName: string | null;
    } | null;
    contributors: Contributor[];
  },
) {
  const { def } = seasonDef(season);
  const tracker = await trackerData(tx, season.id, 50);
  const stats = (
    await tx.execute<Record<string, number>>(sql`
      select
        (select count(*)::int from players where season_id = ${season.id}) as players,
        (select count(*)::int from trades where season_id = ${season.id} and status = 'completed') as trades,
        (select count(*)::int from market_fills where season_id = ${season.id} and not npc) as market_fills,
        (select coalesce(sum(qty), 0)::int from inventory_stacks where season_id = ${season.id} and item_key = 'gold' and holder not like 'sys:%') as gold_supply,
        (select coalesce(sum(delta), 0)::int from ledger_entries where season_id = ${season.id} and holder = 'sys:burn' and item_key = 'gold') as gold_burned,
        (select count(*)::int from item_instances i join item_types t on t.season_id = i.season_id and t.key = i.item_key and t.tier = 3 where i.season_id = ${season.id}) as components_crafted`)
  ).rows[0]!;
  const durationMs = season.liveAt ? at.getTime() - season.liveAt.getTime() : 0;

  await tx.insert(seasonResults).values({
    seasonId: season.id,
    winnerPlayerId: outcome.winner?.playerId ?? null,
    winnerUserId: outcome.winner?.userId ?? null,
    winnerName: outcome.winner?.name ?? null,
    winnerGuildName: outcome.winner?.guildName ?? null,
    relicName: def.relic.name,
    endedAt: at,
    durationMs: Math.min(durationMs, 2_000_000_000),
    contributors: outcome.contributors,
    standings: [...tracker.players, ...tracker.guilds] as unknown as Record<string, unknown>[],
    stats,
  });

  if (outcome.winner) {
    const winnerCos = `s${season.number}-relic-bearer`;
    const contribCos = `s${season.number}-relic-hunter`;
    await tx
      .insert(cosmetics)
      .values([
        {
          id: winnerCos,
          name: `Bearer of ${def.relic.name}`,
          kind: 'title',
          description: `Crafted the Relic in season ${season.number}. One of one.`,
          oneOfOne: true,
          seasonId: season.id,
        },
        {
          id: contribCos,
          name: `Relic Hunter, Season ${season.number}`,
          kind: 'badge',
          description: `Helped forge ${def.relic.name}.`,
          seasonId: season.id,
        },
      ])
      .onConflictDoNothing();
    await tx
      .insert(userCosmetics)
      .values({ userId: outcome.winner.userId, cosmeticId: winnerCos, source: 'season_win' })
      .onConflictDoNothing();
    await tx
      .insert(hallOfFame)
      .values({
        seasonId: season.id,
        userId: outcome.winner.userId,
        displayName: outcome.winner.name,
        kind: 'winner',
        role: outcome.winner.role,
        guildName: outcome.winner.guildName,
        createdAt: at,
      });
    await tx
      .insert(achievements)
      .values({
        userId: outcome.winner.userId,
        key: `relic_winner_s${season.number}`,
        seasonId: season.id,
      })
      .onConflictDoNothing();
    for (const c of outcome.contributors) {
      await tx
        .insert(userCosmetics)
        .values({ userId: c.userId, cosmeticId: contribCos, source: 'season_contribution' })
        .onConflictDoNothing();
      await tx
        .insert(achievements)
        .values({
          userId: c.userId,
          key: `relic_contributor_s${season.number}`,
          seasonId: season.id,
        })
        .onConflictDoNothing();
      if (c.playerId !== outcome.winner.playerId) {
        await tx
          .insert(hallOfFame)
          .values({
            seasonId: season.id,
            userId: c.userId,
            displayName: c.name,
            kind: 'contributor',
            role: c.role,
            createdAt: at,
          });
      }
    }
  }
  await tx.update(seasons).set({ status: 'ended', endedAt: at }).where(eq(seasons.id, season.id));
}

/** Auto-schedule the next season with a fresh recipe graph. */
export async function scheduleNextSeason(tx: Tx, prev: SeasonRow, at: Date) {
  const [pending] = await tx
    .select({ id: seasons.id })
    .from(seasons)
    .where(inArray(seasons.status, ['scheduled', 'registration']))
    .limit(1);
  if (pending) return null;
  const gapMs = (gameConfig.season.nextSeasonGapHours * 3_600_000) / prev.timeMultiplier;
  return createSeason(tx, {
    startsAt: new Date(at.getTime() + gapMs),
    registrationAt: at,
    timeMultiplier: prev.timeMultiplier,
    isMini: prev.isMini,
  });
}

export async function activeRitual(tx: DbOrTx, seasonId: string) {
  const [r] = await tx
    .select({ ritual: rituals, name: users.displayName, anon: users.anonymousOnTracker })
    .from(rituals)
    .innerJoin(players, eq(players.id, rituals.playerId))
    .innerJoin(users, eq(users.id, players.userId))
    .where(and(eq(rituals.seasonId, seasonId), eq(rituals.status, 'active')));
  return r
    ? {
        id: r.ritual.id,
        startedAt: r.ritual.startedAt,
        completesAt: r.ritual.completesAt,
        playerName: r.anon ? 'A hidden contender' : r.name,
      }
    : null;
}
