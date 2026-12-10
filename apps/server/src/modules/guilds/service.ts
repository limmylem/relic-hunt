import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import { gameConfig, GOLD, type TradeLine } from '@relic/shared';
import type { DbOrTx, Tx } from '../../db/tx';
import {
  guildInvites,
  guildMembers,
  guilds,
  guildVaultEntries,
  itemInstances,
  players,
  users,
} from '../../db/schema';
import { holder } from '../../ledger/holders';
import { assertCapacity, ledgerCtx, moveInstance, moveStack } from '../../ledger/ledger';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import type { PlayerCtx } from '../players/context';
import { inventoryView, playerByName } from '../players/service';
import type { SeasonRow } from '../seasons/service';

export type Rank = 'leader' | 'officer' | 'member';
const RANK_ORDER: Record<Rank, number> = { leader: 3, officer: 2, member: 1 };
const g = gameConfig.guilds;

async function membership(tx: DbOrTx, playerId: string) {
  const [m] = await tx.select().from(guildMembers).where(eq(guildMembers.playerId, playerId));
  return m ?? null;
}

async function requireMember(tx: Tx, pc: PlayerCtx, min: Rank = 'member') {
  const m = await membership(tx, pc.player.id);
  if (!m) throw conflict('You are not in a guild');
  if (RANK_ORDER[m.rank as Rank] < RANK_ORDER[min])
    throw forbidden(`Only a guild ${min} or higher can do that`);
  // Serialise membership changes per guild.
  await tx.select({ id: guilds.id }).from(guilds).where(eq(guilds.id, m.guildId)).for('update');
  return m;
}

async function addMember(tx: Tx, guildId: string, playerId: string, rank: Rank, now: Date) {
  await tx.insert(guildMembers).values({ guildId, playerId, rank, joinedAt: now });
  await tx.update(players).set({ guildId }).where(eq(players.id, playerId));
}

export async function createGuild(
  tx: Tx,
  pc: PlayerCtx,
  body: { name: string; tag: string; description: string },
  now: Date,
) {
  if (await membership(tx, pc.player.id)) throw conflict('Leave your guild first');
  const lctx = ledgerCtx(pc.season.id, 'guild_create', now, pc.season.timeMultiplier, {
    type: 'player',
    id: pc.player.id,
  });
  await moveStack(tx, lctx, {
    from: holder.player(pc.player.id),
    to: holder.burn,
    item: GOLD,
    qty: g.createGold,
  });
  const [guild] = await tx
    .insert(guilds)
    .values({ seasonId: pc.season.id, ...body, createdAt: now })
    .returning()
    .catch((err) => {
      if (String(err?.cause?.code ?? err?.code) === '23505')
        throw conflict('That guild name is taken');
      throw err;
    });
  await addMember(tx, guild!.id, pc.player.id, 'leader', now);
  return guild!;
}

export async function invite(tx: Tx, pc: PlayerCtx, name: string, now: Date) {
  const m = await requireMember(tx, pc, 'officer');
  const target = await playerByName(tx, pc.season.id, name);
  if (await membership(tx, target.player.id)) throw conflict('That player is already in a guild');
  const [inv] = await tx
    .insert(guildInvites)
    .values({
      guildId: m.guildId,
      playerId: target.player.id,
      invitedByPlayerId: pc.player.id,
      createdAt: now,
      expiresAt: new Date(now.getTime() + g.inviteExpiryHours * 3_600_000),
    })
    .returning();
  return { inviteId: inv!.id, userId: target.user.id };
}

export async function acceptInvite(tx: Tx, pc: PlayerCtx, inviteId: string, now: Date) {
  const [inv] = await tx
    .select()
    .from(guildInvites)
    .where(eq(guildInvites.id, inviteId))
    .for('update');
  if (!inv || inv.playerId !== pc.player.id) throw notFound('Invite not found');
  if (inv.status !== 'open' || inv.expiresAt <= now)
    throw conflict('That invite is no longer valid');
  if (await membership(tx, pc.player.id)) throw conflict('Leave your guild first');
  await tx.select({ id: guilds.id }).from(guilds).where(eq(guilds.id, inv.guildId)).for('update');
  const [{ n } = { n: 0 }] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(guildMembers)
    .where(eq(guildMembers.guildId, inv.guildId));
  if (n >= g.maxMembers) throw conflict('That guild is full');
  await tx.update(guildInvites).set({ status: 'accepted' }).where(eq(guildInvites.id, inv.id));
  await addMember(tx, inv.guildId, pc.player.id, 'member', now);
  return inv.guildId;
}

export async function declineInvite(tx: Tx, pc: PlayerCtx, inviteId: string) {
  const res = await tx
    .update(guildInvites)
    .set({ status: 'declined' })
    .where(
      and(
        eq(guildInvites.id, inviteId),
        eq(guildInvites.playerId, pc.player.id),
        eq(guildInvites.status, 'open'),
      ),
    )
    .returning();
  if (res.length === 0) throw notFound('Invite not found');
}

async function removeMember(
  tx: Tx,
  season: SeasonRow,
  guildId: string,
  playerId: string,
  now: Date,
) {
  await tx.delete(guildMembers).where(eq(guildMembers.playerId, playerId));
  await tx.update(players).set({ guildId: null }).where(eq(players.id, playerId));
  const rest = await tx
    .select()
    .from(guildMembers)
    .where(eq(guildMembers.guildId, guildId))
    .orderBy(asc(guildMembers.joinedAt));
  if (rest.length === 0) {
    // Last one out takes the vault.
    const lctx = ledgerCtx(season.id, 'guild_disband', now, season.timeMultiplier, {
      type: 'guild',
      id: guildId,
    });
    const vault = await inventoryView(tx, season, holder.guild(guildId), now);
    if (vault.gold > 0)
      await moveStack(tx, lctx, {
        from: holder.guild(guildId),
        to: holder.player(playerId),
        item: GOLD,
        qty: vault.gold,
      });
    for (const s of vault.stacks)
      await moveStack(tx, lctx, {
        from: holder.guild(guildId),
        to: holder.player(playerId),
        item: s.itemKey,
        qty: s.qty,
      });
    for (const i of vault.instances)
      await moveInstance(tx, lctx, {
        instanceId: i.id,
        from: holder.guild(guildId),
        to: holder.player(playerId),
      });
    return;
  }
  if (!rest.some((r) => r.rank === 'leader')) {
    const heir = rest.find((r) => r.rank === 'officer') ?? rest[0]!;
    await tx
      .update(guildMembers)
      .set({ rank: 'leader' })
      .where(eq(guildMembers.playerId, heir.playerId));
  }
}

export async function leave(tx: Tx, pc: PlayerCtx, now: Date) {
  const m = await requireMember(tx, pc);
  await removeMember(tx, pc.season, m.guildId, pc.player.id, now);
  return m.guildId;
}

export async function kick(tx: Tx, pc: PlayerCtx, playerId: string, now: Date) {
  const me = await requireMember(tx, pc, 'officer');
  const target = await membership(tx, playerId);
  if (!target || target.guildId !== me.guildId) throw notFound('Not a member of your guild');
  if (RANK_ORDER[target.rank as Rank] >= RANK_ORDER[me.rank as Rank])
    throw forbidden('You cannot remove someone of equal or higher rank');
  await removeMember(tx, pc.season, me.guildId, playerId, now);
  return me.guildId;
}

export async function setRank(tx: Tx, pc: PlayerCtx, playerId: string, rank: 'officer' | 'member') {
  const me = await requireMember(tx, pc, 'leader');
  const target = await membership(tx, playerId);
  if (!target || target.guildId !== me.guildId || playerId === pc.player.id)
    throw notFound('Not a member of your guild');
  await tx.update(guildMembers).set({ rank }).where(eq(guildMembers.playerId, playerId));
}

/** Deposit (any member) or withdraw (officers freely, members within a daily cap). */
export async function vaultMove(
  tx: Tx,
  pc: PlayerCtx,
  line: TradeLine,
  dir: 'deposit' | 'withdraw',
  now: Date,
) {
  const m = await requireMember(tx, pc);
  const me = holder.player(pc.player.id);
  const vault = holder.guild(m.guildId);
  const [from, to] = dir === 'deposit' ? [me, vault] : [vault, me];
  const lctx = ledgerCtx(pc.season.id, `vault_${dir}`, now, pc.season.timeMultiplier, {
    type: 'guild',
    id: m.guildId,
  });
  let itemKey: string;
  let qty: number;
  let instanceId: string | null = null;
  if ('instanceId' in line) {
    const [inst] = await tx
      .select()
      .from(itemInstances)
      .where(eq(itemInstances.id, line.instanceId));
    if (!inst) throw notFound('Item not found');
    itemKey = inst.itemKey;
    qty = 1;
    instanceId = inst.id;
  } else {
    if (line.itemKey !== GOLD && !pc.idx.items.get(line.itemKey)?.stackable)
      throw badRequest('Unknown item');
    itemKey = line.itemKey;
    qty = line.qty;
  }

  if (dir === 'withdraw' && m.rank === 'member') {
    if (itemKey === GOLD) throw forbidden('Only officers can withdraw Gold');
    const since = new Date(now.getTime() - 86_400_000);
    const [{ taken } = { taken: 0 }] = await tx
      .select({ taken: sql<number>`coalesce(-sum(${guildVaultEntries.qty}), 0)::int` })
      .from(guildVaultEntries)
      .where(
        and(
          eq(guildVaultEntries.playerId, pc.player.id),
          eq(guildVaultEntries.guildId, m.guildId),
          sql`${guildVaultEntries.qty} < 0`,
          gt(guildVaultEntries.createdAt, since),
        ),
      );
    if (taken + qty > g.memberDailyWithdrawUnits)
      throw forbidden(`Members may withdraw ${g.memberDailyWithdrawUnits} items per day`);
  }

  if (instanceId) await moveInstance(tx, lctx, { instanceId, from, to });
  else await moveStack(tx, lctx, { from, to, item: itemKey, qty });
  if (dir === 'withdraw') await assertCapacity(tx, pc.season.id, me, pc.player.capacity);
  await tx
    .insert(guildVaultEntries)
    .values({
      guildId: m.guildId,
      playerId: pc.player.id,
      itemKey,
      instanceId,
      qty: dir === 'deposit' ? qty : -qty,
      createdAt: now,
    });
  return m.guildId;
}

export async function guildView(db: DbOrTx, season: SeasonRow, guildId: string, now: Date) {
  const [guild] = await db.select().from(guilds).where(eq(guilds.id, guildId));
  if (!guild) throw notFound('Guild not found');
  const members = await db
    .select({
      playerId: guildMembers.playerId,
      rank: guildMembers.rank,
      joinedAt: guildMembers.joinedAt,
      name: users.displayName,
      role: players.role,
      userId: users.id,
    })
    .from(guildMembers)
    .innerJoin(players, eq(players.id, guildMembers.playerId))
    .innerJoin(users, eq(users.id, players.userId))
    .where(eq(guildMembers.guildId, guildId))
    .orderBy(asc(guildMembers.joinedAt));
  const comps = await db.execute<{ holder: string; item_key: string }>(sql`
    select i.holder, i.item_key from item_instances i
    join item_types t on t.season_id = i.season_id and t.key = i.item_key and t.tier = 3
    where i.season_id = ${season.id} and (i.holder = ${holder.guild(guildId)} or i.holder in (
      select 'p:' || player_id::text from guild_members where guild_id = ${guildId}))`);
  const log = await db
    .select({ entry: guildVaultEntries, name: users.displayName })
    .from(guildVaultEntries)
    .innerJoin(players, eq(players.id, guildVaultEntries.playerId))
    .innerJoin(users, eq(users.id, players.userId))
    .where(eq(guildVaultEntries.guildId, guildId))
    .orderBy(desc(guildVaultEntries.createdAt))
    .limit(50);
  return {
    guild,
    members: members.map((mm) => ({
      ...mm,
      components: comps.rows
        .filter((c) => c.holder === holder.player(mm.playerId))
        .map((c) => c.item_key),
    })),
    vault: await inventoryView(db, season, holder.guild(guildId), now),
    progress: [...new Set(comps.rows.map((c) => c.item_key))],
    auditLog: log.map((l) => ({ ...l.entry, name: l.name })),
  };
}

export async function myInvites(db: DbOrTx, playerId: string, now: Date) {
  return db
    .select({
      id: guildInvites.id,
      guildName: guilds.name,
      guildTag: guilds.tag,
      expiresAt: guildInvites.expiresAt,
    })
    .from(guildInvites)
    .innerJoin(guilds, eq(guilds.id, guildInvites.guildId))
    .where(
      and(
        eq(guildInvites.playerId, playerId),
        eq(guildInvites.status, 'open'),
        gt(guildInvites.expiresAt, now),
      ),
    );
}

export async function listGuilds(db: DbOrTx, seasonId: string) {
  return db
    .select({
      id: guilds.id,
      name: guilds.name,
      tag: guilds.tag,
      description: guilds.description,
      members: sql<number>`(select count(*)::int from guild_members m where m.guild_id = ${guilds.id})`,
    })
    .from(guilds)
    .where(eq(guilds.seasonId, seasonId))
    .orderBy(asc(guilds.name));
}
