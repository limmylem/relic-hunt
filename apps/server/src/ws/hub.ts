import type { WebSocket } from 'ws';

export interface WsMessage {
  type: string;
  data?: unknown;
}

interface Client {
  socket: WebSocket;
  userId: string | null;
  guildId: string | null;
}

/**
 * In-process pub/sub for live updates (single server, see DESIGN.md). Messages
 * are hints to refetch or small public payloads; never authoritative state.
 */
export class Hub {
  private clients = new Set<Client>();

  add(socket: WebSocket, userId: string | null, guildId: string | null): Client {
    const client = { socket, userId, guildId };
    this.clients.add(client);
    socket.on('close', () => this.clients.delete(client));
    return client;
  }

  setGuild(userId: string, guildId: string | null): void {
    for (const c of this.clients) if (c.userId === userId) c.guildId = guildId;
  }

  private send(c: Client, msg: WsMessage): void {
    if (c.socket.readyState === 1) c.socket.send(JSON.stringify(msg));
  }

  /** Everyone, including logged-out spectators. */
  broadcast(msg: WsMessage): void {
    for (const c of this.clients) this.send(c, msg);
  }

  toUser(userId: string, msg: WsMessage): void {
    for (const c of this.clients) if (c.userId === userId) this.send(c, msg);
  }

  toGuild(guildId: string, msg: WsMessage): void {
    for (const c of this.clients) if (c.guildId === guildId) this.send(c, msg);
  }

  get size(): number {
    return this.clients.size;
  }
}
