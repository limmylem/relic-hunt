import type { FastifyInstance } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import {
  changeRegionBody,
  changeRoleBody,
  craftBody,
  gatherBody,
  gameConfig,
  idParams,
  joinSeasonBody,
  profileUpdate,
  repairBody,
  ROLE_DEFS,
  REGIONS,
} from '@relic/shared';
import type { AppCtx } from '../../context';
import {
  ledgerEntries,
  players,
  users,
  userCosmetics,
  chatMessages,
  gifts,
  trades,
} from '../../db/schema';
import { withTx } from '../../db/tx';
import { clock } from '../../lib/clock';
import { conflict } from '../../lib/errors';
import { mutate, parse, requireUser } from '../../lib/http';
import { holder } from '../../ledger/holders';
import {
  cancelLastAction,
  enqueueAction,
  listActions,
  resolveDueForPlayer,
} from '../actions/service';
import { INVITE_COOKIE } from '../auth/routes';
import { repairItem } from '../inventory/repair';
import { currentSeason, publicSeason } from '../seasons/service';
import { findPlayer, lockPlayerCtx } from './context';
import {
  changeRole,
  claimDailyBonus,
  inventoryView,
  joinSeason,
  playerView,
  recipesView,
  upgradeStorage,
} from './service';

export function playerRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.get('/api/meta', async () => ({
    title: gameConfig.game.title,
    tagline: gameConfig.game.tagline,
    roles: ROLE_DEFS,
    regions: REGIONS,
    config: {
      energyMax: gameConfig.energy.max,
      queueSize: gameConfig.actions.queueSize,
      marketFee: gameConfig.economy.market.feeRate,
      traderFee: gameConfig.economy.market.traderFeeRate,
      ritualMinutes: gameConfig.season.ritualMinutes,
      roleChangeEnergy: gameConfig.roles.changeEnergyCost,
      roleChangeGold: gameConfig.economy.sinks.roleChangeGold,
      altarGold: gameConfig.economy.sinks.altarGold,
      altarEnergy: gameConfig.economy.sinks.altarEnergy,
      minUsableCondition: gameConfig.economy.decay.minUsableCondition,
      monetisation: gameConfig.features.monetisation,
    },
  }));

  app.get('/api/me', async (req) => {
    if (!req.user) return { user: null };
    const [u] = await ctx.db.select().from(users).where(eq(users.id, req.user.id));
    const { season, player } = await findPlayer(ctx.db, req.user.id);
    return {
      user: {
        id: u!.id,
        displayName: u!.displayName,
        bio: u!.bio,
        isAdmin: u!.isAdmin,
        email: u!.email,
        anonymousOnTracker: u!.anonymousOnTracker,
        createdAt: u!.createdAt,
        mutedUntil: u!.mutedUntil,
      },
      csrfToken: req.csrfToken,
      seasonId: season?.id ?? null,
      playerId: player?.id ?? null,
      pendingInvite: req.cookies[INVITE_COOKIE] ?? null,
    };
  });

  app.patch('/api/me', async (req) => {
    const body = parse(profileUpdate, req.body);
    return mutate(ctx, req, async (tx) => {
      const user = requireUser(req);
      await tx.update(users).set(body).where(eq(users.id, user.id));
      return { ok: true };
    }).catch((err) => {
      if (String(err?.cause?.code ?? err?.code) === '23505') throw conflict('That name is taken');
      throw err;
    });
  });

  app.get('/api/season/current', async () => {
    const season = await currentSeason(ctx.db);
    return { season: season ? publicSeason(season) : null, now: clock.now() };
  });

  app.post('/api/season/join', async (req) => {
    const body = parse(joinSeasonBody, req.body);
    const user = requireUser(req);
    const { season } = await findPlayer(ctx.db, user.id);
    if (!season) throw conflict('No season is open');
    const invite = body.inviteCode ?? req.cookies[INVITE_COOKIE];
    const player = await mutate(ctx, req, (tx) =>
      joinSeason(tx, user.id, season.id, { ...body, inviteCode: invite }, clock.now()),
    );
    return { playerId: player.id };
  });

  /** Dashboard state. Resolves due actions lazily. */
  app.get('/api/player', async (req) => {
    const user = requireUser(req);
    const now = clock.now();
    const effects: (() => void)[] = [];
    const out = await withTx(ctx.db, async (tx) => {
      const { season, player } = await findPlayer(tx, user.id);
      if (!season || !player) return { player: null };
      await resolveDueForPlayer(ctx, tx, season, player.id, now, (cb) => effects.push(cb));
      const [fresh] = await tx.select().from(players).where(eq(players.id, player.id));
      const actions = await listActions(tx, player.id);
      return {
        player: await playerView(tx, season, fresh!, now),
        actions,
        inventory: await inventoryView(tx, season, holder.player(player.id), now),
      };
    });
    effects.forEach((e) => e());
    return { ...out, now };
  });

  app.get('/api/recipes', async (req) => {
    const user = requireUser(req);
    const { season, player } = await findPlayer(ctx.db, user.id);
    if (!season) throw conflict('No season');
    return recipesView(ctx.db, season, (player?.role as never) ?? null, player?.id ?? null);
  });

  app.post('/api/player/role', async (req) => {
    const { role } = parse(changeRoleBody, req.body);
    return mutate(ctx, req, async (tx) => {
      const pc = await lockPlayerCtx(tx, requireUser(req).id);
      await changeRole(tx, pc, role, clock.now());
      return { ok: true };
    });
  });

  app.post('/api/player/region', async (req) => {
    const { region } = parse(changeRegionBody, req.body);
    return mutate(ctx, req, async (tx) => {
      const pc = await lockPlayerCtx(tx, requireUser(req).id);
      await tx.update(players).set({ region }).where(eq(players.id, pc.player.id));
      return { ok: true };
    });
  });

  app.post('/api/player/daily', async (req) =>
    mutate(ctx, req, async (tx) => {
      const pc = await lockPlayerCtx(tx, requireUser(req).id);
      return { granted: await claimDailyBonus(tx, pc, clock.now()) };
    }),
  );

  app.post('/api/player/storage', async (req) =>
    mutate(ctx, req, async (tx) => {
      const pc = await lockPlayerCtx(tx, requireUser(req).id);
      return upgradeStorage(tx, pc, clock.now());
    }),
  );

  app.post(
    '/api/actions/gather',
    {
      config: {
        rateLimit: { max: gameConfig.rateLimits.actionsPerMinute, timeWindow: '1 minute' },
      },
    },
    async (req) => {
      const { raw } = parse(gatherBody, req.body);
      return mutate(ctx, req, async (tx, after) => {
        const pc = await lockPlayerCtx(tx, requireUser(req).id);
        const a = await enqueueAction(ctx, tx, pc, { kind: 'gather', raw }, clock.now(), after);
        return { actionId: a.id, endsAt: a.endsAt };
      });
    },
  );

  app.post(
    '/api/actions/craft',
    {
      config: {
        rateLimit: { max: gameConfig.rateLimits.actionsPerMinute, timeWindow: '1 minute' },
      },
    },
    async (req) => {
      const { output } = parse(craftBody, req.body);
      return mutate(ctx, req, async (tx, after) => {
        const pc = await lockPlayerCtx(tx, requireUser(req).id);
        const a = await enqueueAction(ctx, tx, pc, { kind: 'craft', output }, clock.now(), after);
        return { actionId: a.id, endsAt: a.endsAt };
      });
    },
  );

  app.delete('/api/actions/:id', async (req) => {
    const { id } = parse(idParams, req.params);
    return mutate(ctx, req, async (tx) => {
      const pc = await lockPlayerCtx(tx, requireUser(req).id);
      await cancelLastAction(ctx, tx, pc, id, clock.now());
      return { ok: true };
    });
  });

  app.post('/api/inventory/repair', async (req) => {
    const body = parse(repairBody, req.body);
    return mutate(ctx, req, async (tx) => {
      const pc = await lockPlayerCtx(tx, requireUser(req).id);
      return repairItem(tx, pc, body, clock.now());
    });
  });

  /** GDPR-style export of the user's own data. */
  app.get('/api/account/export', async (req) => {
    const user = requireUser(req);
    const [u] = await ctx.db.select().from(users).where(eq(users.id, user.id));
    const ps = await ctx.db.select().from(players).where(eq(players.userId, user.id));
    const holders = ps.map((p) => holder.player(p.id));
    const ledger = [];
    for (const h of holders)
      ledger.push(
        ...(await ctx.db
          .select()
          .from(ledgerEntries)
          .where(eq(ledgerEntries.holder, h))
          .orderBy(desc(ledgerEntries.id))
          .limit(5000)),
      );
    const chat = await ctx.db.select().from(chatMessages).where(eq(chatMessages.userId, user.id));
    const cos = await ctx.db.select().from(userCosmetics).where(eq(userCosmetics.userId, user.id));
    const tradeRows = [];
    const giftRows = [];
    for (const p of ps) {
      tradeRows.push(...(await ctx.db.select().from(trades).where(eq(trades.fromPlayerId, p.id))));
      giftRows.push(
        ...(await ctx.db
          .select()
          .from(gifts)
          .where(and(eq(gifts.fromPlayerId, p.id)))),
      );
    }
    return {
      user: u,
      players: ps,
      ledger,
      chat,
      cosmetics: cos,
      trades: tradeRows,
      gifts: giftRows,
      exportedAt: clock.now(),
    };
  });

  /**
   * Delete the account: personal data is erased and the user anonymised.
   * Ledger rows stay (they are needed for economic integrity) but no longer
   * link to personal data.
   */
  app.delete('/api/account', async (req, reply) =>
    mutate(ctx, req, async (tx) => {
      const user = requireUser(req);
      await tx
        .update(users)
        .set({
          email: null,
          discordId: null,
          displayName: `deleted_${user.id.slice(0, 8)}`,
          bio: '',
          deletedAt: clock.now(),
        })
        .where(eq(users.id, user.id));
      await tx
        .update(chatMessages)
        .set({ body: '[deleted]', hidden: true })
        .where(eq(chatMessages.userId, user.id));
      reply.clearCookie('relic_sid', { path: '/' });
      return { ok: true };
    }),
  );
}
