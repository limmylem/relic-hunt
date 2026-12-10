import type { FastifyInstance } from 'fastify';
import {
  chatBody,
  createGuildBody,
  guildInviteBody,
  guildKickBody,
  guildRankBody,
  idParams,
  reportBody,
  vaultBody,
} from '@relic/shared';
import type { AppCtx } from '../../context';
import { clock } from '../../lib/clock';
import { conflict, forbidden } from '../../lib/errors';
import { mutate, parse, requireUser } from '../../lib/http';
import { findPlayer, lockPlayerCtx } from '../players/context';
import { history, postMessage, publicMessage, report } from '../chat/service';
import {
  acceptInvite,
  createGuild,
  declineInvite,
  guildView,
  invite,
  kick,
  leave,
  listGuilds,
  myInvites,
  setRank,
  vaultMove,
} from './service';
import { z } from 'zod';

export function guildRoutes(app: FastifyInstance, ctx: AppCtx): void {
  const refreshGuild = (guildId: string) => ctx.hub.toGuild(guildId, { type: 'guild' });

  app.get('/api/guilds', async (req) => {
    const { season, player } = await findPlayer(ctx.db, requireUser(req).id);
    if (!season) throw conflict('No season');
    return {
      guilds: await listGuilds(ctx.db, season.id),
      mine: player?.guildId ? await guildView(ctx.db, season, player.guildId, clock.now()) : null,
      invites: player ? await myInvites(ctx.db, player.id, clock.now()) : [],
    };
  });

  app.get('/api/guilds/:id', async (req) => {
    const { id } = parse(idParams, req.params);
    const { season } = await findPlayer(ctx.db, requireUser(req).id);
    if (!season) throw conflict('No season');
    const v = await guildView(ctx.db, season, id, clock.now());
    // Outsiders see the public page: no vault contents or audit log.
    return {
      guild: v.guild,
      members: v.members.map(({ userId: _u, ...m }) => m),
      progress: v.progress,
    };
  });

  app.post('/api/guilds', async (req) => {
    const body = parse(createGuildBody, req.body);
    const user = requireUser(req);
    return mutate(ctx, req, async (tx, after) => {
      const pc = await lockPlayerCtx(tx, user.id);
      const guild = await createGuild(tx, pc, body, clock.now());
      after(() => ctx.hub.setGuild(user.id, guild.id));
      return { guildId: guild.id };
    });
  });

  app.post('/api/guilds/invite', async (req) => {
    const { playerName } = parse(guildInviteBody, req.body);
    return mutate(ctx, req, async (tx, after) => {
      const pc = await lockPlayerCtx(tx, requireUser(req).id);
      const res = await invite(tx, pc, playerName, clock.now());
      after(() => ctx.hub.toUser(res.userId, { type: 'guild_invite' }));
      return { inviteId: res.inviteId };
    });
  });

  app.post('/api/guilds/invites/:id/accept', async (req) => {
    const { id } = parse(idParams, req.params);
    const user = requireUser(req);
    return mutate(ctx, req, async (tx, after) => {
      const pc = await lockPlayerCtx(tx, user.id);
      const guildId = await acceptInvite(tx, pc, id, clock.now());
      after(() => {
        ctx.hub.setGuild(user.id, guildId);
        refreshGuild(guildId);
      });
      return { guildId };
    });
  });

  app.post('/api/guilds/invites/:id/decline', async (req) => {
    const { id } = parse(idParams, req.params);
    return mutate(ctx, req, async (tx) => {
      const pc = await lockPlayerCtx(tx, requireUser(req).id);
      await declineInvite(tx, pc, id);
      return { ok: true };
    });
  });

  app.post('/api/guilds/leave', async (req) => {
    const user = requireUser(req);
    return mutate(ctx, req, async (tx, after) => {
      const pc = await lockPlayerCtx(tx, user.id);
      const guildId = await leave(tx, pc, clock.now());
      after(() => {
        ctx.hub.setGuild(user.id, null);
        refreshGuild(guildId);
      });
      return { ok: true };
    });
  });

  app.post('/api/guilds/kick', async (req) => {
    const { playerId } = parse(guildKickBody, req.body);
    return mutate(ctx, req, async (tx, after) => {
      const pc = await lockPlayerCtx(tx, requireUser(req).id);
      const guildId = await kick(tx, pc, playerId, clock.now());
      after(() => refreshGuild(guildId));
      return { ok: true };
    });
  });

  app.post('/api/guilds/rank', async (req) => {
    const { playerId, rank } = parse(guildRankBody, req.body);
    return mutate(ctx, req, async (tx) => {
      const pc = await lockPlayerCtx(tx, requireUser(req).id);
      await setRank(tx, pc, playerId, rank);
      return { ok: true };
    });
  });

  for (const dir of ['deposit', 'withdraw'] as const) {
    app.post(`/api/guilds/vault/${dir}`, async (req) => {
      const { line } = parse(vaultBody, req.body);
      return mutate(ctx, req, async (tx, after) => {
        const pc = await lockPlayerCtx(tx, requireUser(req).id);
        const guildId = await vaultMove(tx, pc, line, dir, clock.now());
        after(() => {
          refreshGuild(guildId);
          ctx.hub.broadcast({ type: 'tracker' });
        });
        return { ok: true };
      });
    });
  }

  // ---------------------------------------------------------------- chat

  const channelFor = async (userId: string, channel: 'global' | 'guild') => {
    const { season, player } = await findPlayer(ctx.db, userId);
    if (channel === 'global') return { name: 'global', season, guildId: null };
    if (!player?.guildId) throw forbidden('You are not in a guild');
    return { name: `guild:${player.guildId}`, season, guildId: player.guildId };
  };

  app.get('/api/chat', async (req) => {
    const { channel } = parse(z.object({ channel: z.enum(['global', 'guild']) }), req.query);
    const ch = await channelFor(requireUser(req).id, channel);
    return { messages: await history(ctx.db, ch.name) };
  });

  app.post('/api/chat', async (req) => {
    const body = parse(chatBody, req.body);
    const user = requireUser(req);
    const ch = await channelFor(user.id, body.channel);
    return mutate(ctx, req, async (tx, after) => {
      const msg = await postMessage(
        tx,
        user,
        ch.name,
        ch.season?.id ?? null,
        body.body,
        clock.now(),
      );
      const payload = { type: 'chat', data: publicMessage(msg) };
      after(() => (ch.guildId ? ctx.hub.toGuild(ch.guildId, payload) : ctx.hub.broadcast(payload)));
      return publicMessage(msg);
    });
  });

  app.post('/api/reports', async (req) => {
    const body = parse(reportBody, req.body);
    const user = requireUser(req);
    return mutate(ctx, req, async (tx) => {
      await report(tx, user, body);
      return { ok: true };
    });
  });
}
