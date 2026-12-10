import type { AppCtx } from '../context';
import { clock } from '../lib/clock';
import { systemTx } from '../lib/http';
import { playersWithDueActions, resolveDueForPlayer } from '../modules/actions/service';
import { currentSeason } from '../modules/seasons/service';
import { lockPlayerById } from '../modules/players/context';

/** Resolve due actions for everyone (so offline players' results land too). */
export async function resolveActionsJob(ctx: AppCtx): Promise<number> {
  const season = await currentSeason(ctx.db);
  if (!season || (season.status !== 'live' && season.status !== 'ritual')) return 0;
  const now = clock.now();
  const ids = await systemTx(ctx, (tx) => playersWithDueActions(tx, season.id, now));
  let n = 0;
  for (const id of ids) {
    n += await systemTx(ctx, async (tx, after) => {
      await lockPlayerById(tx, id);
      return resolveDueForPlayer(ctx, tx, season, id, now, after);
    });
  }
  return n;
}
