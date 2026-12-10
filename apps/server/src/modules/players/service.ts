import { and, eq, ilike, sql } from 'drizzle-orm';
import {
  catchUpBonus,
  conditionAt,
  gameDaysBetween,
  grantEnergy,
  spendEnergy,
  viewEnergy,
  visibleRecipes,
} from '@relic/engine';
import { gameConfig, GOLD, type JoinSeasonBody, type Role } from '@relic/shared';
import type { DbOrTx, Tx } from '../../db/tx';
import { actionQueue, itemInstances, players, referrals, users } from '../../db/schema';
import { revealedFor } from '../world/clues';
import { holder } from '../../ledger/holders';
import { balancesOf, ledgerCtx, moveStack, usedCapacity } from '../../ledger/ledger';
import { conflict, notFound } from '../../lib/errors';
import { shortCode } from '../../lib/hash';
import {
  assertJoinable,
  daysSinceLive,
  lockSeason,
  seasonDef,
  type SeasonRow,
} from '../seasons/service';
import { energyStateOf, saveEnergy, type PlayerCtx, type PlayerRow } from './context';

export async function joinSeason(
  tx: Tx,
  userId: string,
  seasonId: string,
  body: JoinSeasonBody,
  now: Date,
): Promise<PlayerRow> {
  const season = await lockSeason(tx, seasonId);
  assertJoinable(season);
  const [existing] = await tx
    .select()
    .from(players)
    .where(and(eq(players.userId, userId), eq(players.seasonId, season.id)));
  if (existing) throw conflict('You already joined this season');

  let inviter: PlayerRow | undefined;
  if (body.inviteCode) {
    [inviter] = await tx
      .select()
      .from(players)
      .where(and(eq(players.inviteCode, body.inviteCode), eq(players.seasonId, season.id)));
    if (inviter?.userId === userId) inviter = undefined;
  }
  const bonus =
    season.status === 'registration' ? 0 : catchUpBonus(daysSinceLive(season, now), gameConfig);
  const [player] = await tx
    .insert(players)
    .values({
      userId,
      seasonId: season.id,
      role: body.role,
      region: body.region ?? 'crossroads',
      energy: gameConfig.energy.starting,
      energyUpdatedAt: now,
      bonusGranted: bonus,
      joinedAt: now,
      capacity: gameConfig.economy.inventory.baseCapacity,
      inviteCode: shortCode(8),
      invitedByPlayerId: inviter?.id ?? null,
    })
    .returning();
  if (inviter)
    await tx
      .insert(referrals)
      .values({ seasonId: season.id, inviterPlayerId: inviter.id, inviteePlayerId: player!.id });
  const lctx = ledgerCtx(season.id, 'starting_gold', now, season.timeMultiplier, {
    type: 'player',
    id: player!.id,
  });
  await moveStack(tx, lctx, {
    from: holder.grant,
    to: holder.player(player!.id),
    item: GOLD,
    qty: gameConfig.economy.startingGold,
  });
  return player!;
}

export async function changeRole(tx: Tx, pc: PlayerCtx, role: Role, now: Date): Promise<void> {
  const { player, season } = pc;
  if (player.role === role) throw conflict('You already have that role');
  if (player.roleChanges >= gameConfig.roles.maxChangesPerSeason)
    throw conflict('You have already changed role this season');
  const [{ n } = { n: 0 }] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(actionQueue)
    .where(and(eq(actionQueue.playerId, player.id), eq(actionQueue.status, 'pending')));
  if (n > 0) throw conflict('Finish or cancel your queued actions first');
  const spent = spendEnergy(
    energyStateOf(player),
    gameConfig.roles.changeEnergyCost,
    now,
    season.timeMultiplier,
    gameConfig,
  );
  if (!spent) throw conflict(`Changing role costs ${gameConfig.roles.changeEnergyCost} energy`);
  await saveEnergy(tx, player.id, spent);
  const lctx = ledgerCtx(season.id, 'role_change', now, season.timeMultiplier, {
    type: 'player',
    id: player.id,
  });
  await moveStack(tx, lctx, {
    from: holder.player(player.id),
    to: holder.burn,
    item: GOLD,
    qty: gameConfig.economy.sinks.roleChangeGold,
  });
  await tx
    .update(players)
    .set({ role, roleChanges: player.roleChanges + 1 })
    .where(eq(players.id, player.id));
}

export async function claimDailyBonus(tx: Tx, pc: PlayerCtx, now: Date): Promise<number> {
  const { player, season } = pc;
  if (
    player.lastLoginBonusAt &&
    gameDaysBetween(player.lastLoginBonusAt, now, season.timeMultiplier) < 1
  )
    return 0;
  const amount = gameConfig.energy.dailyLoginBonus;
  await saveEnergy(
    tx,
    player.id,
    grantEnergy(energyStateOf(player), amount, now, season.timeMultiplier, gameConfig),
  );
  await tx.update(players).set({ lastLoginBonusAt: now }).where(eq(players.id, player.id));
  return amount;
}

export async function upgradeStorage(tx: Tx, pc: PlayerCtx, now: Date) {
  const s = gameConfig.economy.sinks;
  const cost = Math.round(
    s.storageUpgradeBaseGold * Math.pow(s.storageUpgradeGrowth, pc.player.storageLevel),
  );
  const lctx = ledgerCtx(pc.season.id, 'storage_upgrade', now, pc.season.timeMultiplier, {
    type: 'player',
    id: pc.player.id,
  });
  await moveStack(tx, lctx, {
    from: holder.player(pc.player.id),
    to: holder.burn,
    item: GOLD,
    qty: cost,
  });
  await tx
    .update(players)
    .set({
      capacity: pc.player.capacity + s.storageUpgradeSlots,
      storageLevel: pc.player.storageLevel + 1,
    })
    .where(eq(players.id, pc.player.id));
  return { cost };
}

export const storageUpgradeCost = (level: number) =>
  Math.round(
    gameConfig.economy.sinks.storageUpgradeBaseGold *
      Math.pow(gameConfig.economy.sinks.storageUpgradeGrowth, level),
  );

/** Everything the dashboard needs about the player. */
export async function playerView(db: DbOrTx, season: SeasonRow, player: PlayerRow, now: Date) {
  const energy = viewEnergy(energyStateOf(player), now, season.timeMultiplier, gameConfig);
  return {
    id: player.id,
    role: player.role as Role,
    region: player.region,
    roleChanges: player.roleChanges,
    energy,
    capacity: player.capacity,
    used: await usedCapacity(db as Tx, season.id, holder.player(player.id)),
    storageLevel: player.storageLevel,
    storageUpgradeCost: storageUpgradeCost(player.storageLevel),
    guildId: player.guildId,
    inviteCode: player.inviteCode,
    canClaimDaily:
      !player.lastLoginBonusAt ||
      gameDaysBetween(player.lastLoginBonusAt, now, season.timeMultiplier) >= 1,
    joinedAt: player.joinedAt,
  };
}

export async function inventoryView(db: DbOrTx, season: SeasonRow, h: string, now: Date) {
  const { idx } = seasonDef(season);
  const stacks = await balancesOf(db as Tx, season.id, h);
  const instances = await db
    .select()
    .from(itemInstances)
    .where(and(eq(itemInstances.seasonId, season.id), eq(itemInstances.holder, h)));
  const cond = (c: number, at: Date, key: string) =>
    idx.items.get(key)?.decays
      ? Math.round(conditionAt(c, at, now, season.timeMultiplier, gameConfig) * 10) / 10
      : 100;
  return {
    gold: stacks.find((s) => s.itemKey === GOLD)?.qty ?? 0,
    stacks: stacks
      .filter((s) => s.itemKey !== GOLD)
      .map((s) => ({
        itemKey: s.itemKey,
        qty: s.qty,
        condition: cond(s.condition, s.conditionUpdatedAt, s.itemKey),
      }))
      .sort((a, b) => a.itemKey.localeCompare(b.itemKey)),
    instances: instances.map((i) => ({
      id: i.id,
      itemKey: i.itemKey,
      condition: cond(i.condition, i.conditionUpdatedAt, i.itemKey),
      craftedByPlayerId: i.craftedByPlayerId,
      craftedAt: i.craftedAt,
      provenance: i.provenance,
    })),
  };
}

/** Item catalogue + the recipes this player may see. */
export async function recipesView(
  db: DbOrTx,
  season: SeasonRow,
  role: Role | null,
  playerId: string | null,
) {
  const { def } = seasonDef(season);
  const revealed = await revealedFor(db, season.id, playerId);
  return {
    items: def.items,
    recipes: visibleRecipes(def, role, revealed).map((r) => ({
      ...r,
      // Your own role's recipes are always known; others need a clue or hint.
      revealed: revealed.has(r.output) || (role !== null && r.role === role),
    })),
    rareSources: def.rareSources,
  };
}

/** Find a player in a season by display name (case-insensitive). */
export async function playerByName(db: DbOrTx, seasonId: string, name: string) {
  const [row] = await db
    .select({ player: players, user: users })
    .from(players)
    .innerJoin(users, eq(users.id, players.userId))
    .where(
      and(
        eq(players.seasonId, seasonId),
        ilike(
          users.displayName,
          name.replace(/[%_\\]/g, (c) => `\\${c}`),
        ),
      ),
    );
  if (!row) throw notFound(`No player named ${name} in this season`);
  return row;
}
