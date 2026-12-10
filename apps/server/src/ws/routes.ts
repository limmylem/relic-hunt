import type { FastifyInstance } from 'fastify';
import { gameConfig } from '@relic/shared';
import type { AppCtx } from '../context';
import { findPlayer } from '../modules/players/context';

/** One socket per tab. Anonymous spectators get public broadcasts only. */
export function wsRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.get('/ws', { websocket: true }, async (socket, req) => {
    let guildId: string | null = null;
    if (req.user) {
      const { player } = await findPlayer(ctx.db, req.user.id);
      guildId = player?.guildId ?? null;
    }
    ctx.hub.add(socket, req.user?.id ?? null, guildId);
    const ping = setInterval(() => socket.ping(), gameConfig.ws.heartbeatSeconds * 1000);
    socket.on('close', () => clearInterval(ping));
    socket.send(JSON.stringify({ type: 'hello', data: { authed: !!req.user } }));
  });
}
