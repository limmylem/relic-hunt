import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  canCraft,
  canGather,
  conditionAt,
  craftPlan,
  createRng,
  gatherPlan,
  grantEnergy,
  isUsable,
  realMs,
  resolveCraft,
  resolveGather,
  spendEnergy,
} from '@relic/engine';
import { gameConfig, type Role } from '@relic/shared';
import type { Tx } from '../../db/tx';
import {
  actionQueue,
  inventoryStacks,
  players,
  referrals,
  seasonMilestones,
} from '../../db/schema';
import { holder } from '../../ledger/holders';
import { assertCapacity, ledgerCtx, mintInstance, moveStack } from '../../ledger/ledger';
import { badRequest, conflict, notFound } from '../../lib/errors';
import type { After } from '../../lib/http';
import type { AppCtx } from '../../context';
import {
  energyStateOf,
  lockPlayerById,
  saveEnergy,
  type PlayerCtx,
  type PlayerRow,
} from '../players/context';
import { seasonDef, type SeasonRow } from '../seasons/service';
import { gatherModifiers } from '../world/modifiers';

export type ActionRow = typeof actionQueue.$inferSelect;
const PENDING = 'pending';

async function pendingActions(tx: Tx, playerId: string): Promise<ActionRow[]> {
  return tx
    .select()
    .from(actionQueue)
    .where(and(eq(actionQueue.playerId, playerId), eq(actionQueue.status, PENDING)))
    .orderBy(asc(actionQueue.endsAt));
}

type EnqueueReq = { kind: 'gather'; raw: string } | { kind: 'craft'; output: string };

/** Enqueue an action. Caller holds the player lock (lockPlayerCtx). */
export async function enqueueAction(
  ctx: AppCtx,
  tx: Tx,
  pc: PlayerCtx,
  req: EnqueueReq,
  now: Date,
  after: After,
) {
  const { season, player, role, idx } = pc;
  await resolveDueForPlayer(ctx, tx, season, player.id, now, after);

  const pending = await pendingActions(tx, player.id);
  if (pending.length >= 1 + gameConfig.actions.queueSize)
    throw conflict('Your action queue is full');
  await assertCapacity(tx, season.id, holder.player(player.id), player.capacity);

  let plan: { energyCost: number; durationMinutes: number };
  let params: Record<string, unknown>;
  if (req.kind === 'gather') {
    if (!canGather(role, req.raw)) throw badRequest(`A ${role} cannot gather that`);
    plan = gatherPlan(role, gameConfig);
    params = { raw: req.raw, region: player.region };
  } else {
    const recipe = idx.recipes.get(req.output);
    if (!recipe || !canCraft(recipe, role)) throw badRequest('Your role cannot craft that');
    plan = craftPlan(recipe, role, gameConfig);
    params = { output: req.output };
  }

  // Energy is fresh state: re-read the player inside the lock.
  const fresh = await lockPlayerById(tx, player.id);
  const spent = spendEnergy(
    energyStateOf(fresh),
    plan.energyCost,
    now,
    season.timeMultiplier,
    gameConfig,
  );
  if (!spent) throw conflict('Not enough energy');
  await saveEnergy(tx, player.id, spent);

  const durationMs = realMs(plan.durationMinutes, season.timeMultiplier);
  const lastEnd = pending.at(-1)?.endsAt;
  const startsAt = lastEnd && lastEnd > now ? lastEnd : now;
  const endsAt = new Date(startsAt.getTime() + durationMs);
  const [action] = await tx
    .insert(actionQueue)
    .values({
      seasonId: season.id,
      playerId: player.id,
      kind: req.kind,
      status: PENDING,
      params,
      energyCost: plan.energyCost,
      durationMs,
      startsAt,
      endsAt,
      createdAt: now,
    })
    .returning();

  if (req.kind === 'craft') {
    // Consume inputs now so they cannot be traded mid-craft.
    const recipe = idx.recipes.get(req.output)!;
    const lctx = ledgerCtx(season.id, 'craft_start', now, season.timeMultiplier, {
      type: 'action',
      id: action!.id,
    });
    for (const input of recipe.inputs) {
      if (idx.items.get(input.item)?.decays) {
        const [stack] = await tx
          .select()
          .from(inventoryStacks)
          .where(
            and(
              eq(inventoryStacks.seasonId, season.id),
              eq(inventoryStacks.holder, holder.player(player.id)),
              eq(inventoryStacks.itemKey, input.item),
            ),
          );
        if (
          stack &&
          !isUsable(
            conditionAt(
              stack.condition,
              stack.conditionUpdatedAt,
              now,
              season.timeMultiplier,
              gameConfig,
            ),
            gameConfig,
          )
        ) {
          throw conflict(`${idx.items.get(input.item)!.name} is too worn to use. Repair it first.`);
        }
      }
      await moveStack(tx, lctx, {
        from: holder.player(player.id),
        to: holder.craft,
        item: input.item,
        qty: input.qty,
      });
    }
  }
  after(() => ctx.hub.toUser(player.userId, { type: 'player' }));
  return action!;
}

/** Cancel the last pending action if it has not started; refunds energy and inputs. */
export async function cancelLastAction(
  ctx: AppCtx,
  tx: Tx,
  pc: PlayerCtx,
  actionId: string,
  now: Date,
) {
  const pending = await pendingActions(tx, pc.player.id);
  const last = pending.at(-1);
  if (!last || last.id !== actionId) throw conflict('Only the last queued action can be cancelled');
  if (last.startsAt && last.startsAt <= now) throw conflict('That action has already started');
  await tx
    .update(actionQueue)
    .set({ status: 'cancelled', resolvedAt: now })
    .where(eq(actionQueue.id, last.id));
  const fresh = await lockPlayerById(tx, pc.player.id);
  await saveEnergy(
    tx,
    fresh.id,
    grantEnergy(energyStateOf(fresh), last.energyCost, now, pc.season.timeMultiplier, gameConfig),
  );
  if (last.kind === 'craft') {
    const recipe = pc.idx.recipes.get(String(last.params.output))!;
    const lctx = ledgerCtx(pc.season.id, 'craft_cancel', now, pc.season.timeMultiplier, {
      type: 'action',
      id: last.id,
    });
    for (const input of recipe.inputs) {
      await moveStack(tx, lctx, {
        from: holder.craft,
        to: holder.player(pc.player.id),
        item: input.item,
        qty: input.qty,
      });
    }
  }
}

/** Resolve one due action. Server-side RNG seeded from the season seed and action id. */
async function resolveAction(
  ctx: AppCtx,
  tx: Tx,
  season: SeasonRow,
  action: ActionRow,
  player: PlayerRow,
  now: Date,
  after: After,
) {
  const { def, idx } = seasonDef(season);
  const rng = createRng(`${season.seed}:action:${action.id}`);
  const role = player.role as Role;
  const at = action.endsAt!;
  const lctx = ledgerCtx(season.id, action.kind, at, season.timeMultiplier, {
    type: 'action',
    id: action.id,
  });
  const me = holder.player(player.id);
  let result: Record<string, unknown>;

  if (action.kind === 'gather') {
    const raw = String(action.params.raw);
    const modifiers = await gatherModifiers(tx, season, at, raw);
    const deltas = resolveGather(
      rng,
      { role, raw, region: String(action.params.region), rareSources: def.rareSources, modifiers },
      gameConfig,
    );
    for (const d of deltas)
      await moveStack(tx, lctx, { from: holder.gather, to: me, item: d.item, qty: d.qty });
    result = { items: deltas };
  } else {
    const recipe = idx.recipes.get(String(action.params.output))!;
    const outcome = resolveCraft(rng, recipe, role, gameConfig);
    if (outcome.success) {
      if (recipe.tier === 3) {
        const instanceId = await mintInstance(tx, lctx, {
          item: recipe.output,
          to: me,
          craftedByPlayerId: player.id,
        });
        await tx.insert(seasonMilestones).values({
          seasonId: season.id,
          kind: 'component_crafted',
          playerId: player.id,
          guildId: player.guildId,
          itemKey: recipe.output,
          title: `${idx.items.get(recipe.output)!.name} was forged`,
          data: { instanceId },
          createdAt: at,
        });
        after(() => ctx.hub.broadcast({ type: 'milestone' }));
        result = { success: true, items: [{ item: recipe.output, qty: 1 }], instanceId };
      } else {
        await moveStack(tx, lctx, { from: holder.craft, to: me, item: recipe.output, qty: 1 });
        result = { success: true, items: [{ item: recipe.output, qty: 1 }] };
      }
    } else {
      for (const r of outcome.refunds)
        await moveStack(tx, lctx, { from: holder.craft, to: me, item: r.item, qty: r.qty });
      result = { success: false, refunds: outcome.refunds };
    }
  }

  await tx
    .update(actionQueue)
    .set({ status: 'done', result, resolvedAt: now })
    .where(eq(actionQueue.id, action.id));
  await tx
    .update(players)
    .set({ actionsCompleted: sql`${players.actionsCompleted} + 1` })
    .where(eq(players.id, player.id));
  if (player.actionsCompleted === 0) await rewardInvite(tx, season, player, at);
  after(() =>
    ctx.hub.toUser(player.userId, {
      type: 'action_done',
      data: { id: action.id, kind: action.kind, result },
    }),
  );
}

/** Both inviter and invitee get energy after the invitee's first action. */
async function rewardInvite(tx: Tx, season: SeasonRow, invitee: PlayerRow, now: Date) {
  if (!invitee.invitedByPlayerId || invitee.inviteRewarded) return;
  const bonus = gameConfig.energy.invites.bonus;
  const fresh = await lockPlayerById(tx, invitee.id);
  await saveEnergy(
    tx,
    fresh.id,
    grantEnergy(energyStateOf(fresh), bonus, now, season.timeMultiplier, gameConfig),
  );
  await tx.update(players).set({ inviteRewarded: true }).where(eq(players.id, invitee.id));
  const inviter = await lockPlayerById(tx, invitee.invitedByPlayerId);
  if (inviter.inviteRewardsGiven < gameConfig.energy.invites.maxRewardsPerInviter) {
    await saveEnergy(
      tx,
      inviter.id,
      grantEnergy(energyStateOf(inviter), bonus, now, season.timeMultiplier, gameConfig),
    );
    await tx
      .update(players)
      .set({ inviteRewardsGiven: sql`${players.inviteRewardsGiven} + 1` })
      .where(eq(players.id, inviter.id));
  }
  await tx
    .update(referrals)
    .set({ rewardedAt: now })
    .where(eq(referrals.inviteePlayerId, invitee.id));
}

/** Resolve a player's due actions (oldest first). Requires the player lock or a fresh tx. */
export async function resolveDueForPlayer(
  ctx: AppCtx,
  tx: Tx,
  season: SeasonRow,
  playerId: string,
  now: Date,
  after: After,
) {
  if (season.status !== 'live' && season.status !== 'ritual') return 0;
  const due = await tx
    .select()
    .from(actionQueue)
    .where(
      and(
        eq(actionQueue.playerId, playerId),
        eq(actionQueue.status, PENDING),
        lte(actionQueue.endsAt, now),
      ),
    )
    .orderBy(asc(actionQueue.endsAt))
    .for('update', { skipLocked: true });
  if (due.length === 0) return 0;
  for (const action of due) {
    const player = await lockPlayerById(tx, playerId);
    await resolveAction(ctx, tx, season, action, player, now, after);
  }
  return due.length;
}

/** Players with due actions in a season (for the background job). */
export async function playersWithDueActions(
  tx: Tx,
  seasonId: string,
  now: Date,
  limit = 500,
): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ playerId: actionQueue.playerId })
    .from(actionQueue)
    .where(
      and(
        eq(actionQueue.seasonId, seasonId),
        eq(actionQueue.status, PENDING),
        lte(actionQueue.endsAt, now),
      ),
    )
    .limit(limit);
  return rows.map((r) => r.playerId);
}

export async function listActions(tx: Tx, playerId: string, limit = 10) {
  const pending = await pendingActions(tx, playerId);
  const recent = await tx
    .select()
    .from(actionQueue)
    .where(and(eq(actionQueue.playerId, playerId), inArray(actionQueue.status, ['done'])))
    .orderBy(desc(actionQueue.resolvedAt))
    .limit(limit);
  return { pending, recent };
}

export function assertActionExists(a: unknown): asserts a {
  if (!a) throw notFound('Action not found');
}
