import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

/** Which queries each server push invalidates. Pushes are hints, never state. */
const INVALIDATE: Record<string, string[][]> = {
  player: [['player']],
  action_done: [['player']],
  market: [['market']],
  market_fill: [['player'], ['market']],
  trade: [['trades'], ['player']],
  gift: [['player']],
  guild: [['guilds'], ['player']],
  guild_invite: [['guilds']],
  tracker: [['spectate'], ['tracker']],
  milestone: [['spectate'], ['feed']],
  feed: [['spectate'], ['feed'], ['catalogue']],
  season: [['season'], ['spectate'], ['player'], ['me']],
  ritual: [['spectate'], ['feed']],
  chat: [['chat']],
};

/** One WebSocket per tab with reconnect and backoff. */
export function useLiveUpdates(): void {
  const qc = useQueryClient();
  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry = 0;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/ws`);
      ws.onopen = () => {
        retry = 0;
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as { type: string; data?: unknown };
          if (msg.type === 'chat') {
            void qc.invalidateQueries({ queryKey: ['chat'] });
            return;
          }
          for (const key of INVALIDATE[msg.type] ?? [])
            void qc.invalidateQueries({ queryKey: key });
        } catch {
          /* ignore malformed */
        }
      };
      ws.onclose = () => {
        if (stopped) return;
        retry = Math.min(retry + 1, 6);
        timer = setTimeout(connect, 500 * 2 ** retry);
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, [qc]);
}
