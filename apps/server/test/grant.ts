import { holder } from '../src/ledger/holders';
import { ledgerCtx, mintInstance, moveStack } from '../src/ledger/ledger';
import { withTx } from '../src/db/tx';
import { clock } from '../src/lib/clock';
import type { TestApp } from './helpers';

/** Test helper: grant items through the ledger, as an admin grant would. */
export async function grantItems(
  t: TestApp,
  seasonId: string,
  playerId: string,
  items: { item: string; qty: number }[],
) {
  await withTx(t.handle.db, async (tx) => {
    const ctx = ledgerCtx(seasonId, 'admin_grant', clock.now(), 1);
    for (const i of items)
      await moveStack(tx, ctx, {
        from: holder.grant,
        to: holder.player(playerId),
        item: i.item,
        qty: i.qty,
      });
  });
}

export async function grantInstance(
  t: TestApp,
  seasonId: string,
  playerId: string,
  item: string,
): Promise<string> {
  return withTx(t.handle.db, async (tx) => {
    const ctx = ledgerCtx(seasonId, 'admin_grant', clock.now(), 1);
    return mintInstance(tx, ctx, {
      item,
      to: holder.player(playerId),
      craftedByPlayerId: playerId,
      from: holder.grant,
    });
  });
}
