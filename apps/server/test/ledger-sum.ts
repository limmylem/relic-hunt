import { sql } from 'drizzle-orm';
import type { TestApp } from './helpers';

/** Quick conservation check used by many tests: every tx sums to zero per item. */
export async function unbalancedTxs(t: TestApp): Promise<number> {
  const r = await t.handle.db.execute<{ n: number }>(sql`
    select count(*)::int as n from (
      select tx_id, item_key, coalesce(instance_id::text, '') from ledger_entries
      group by 1, 2, 3 having sum(delta) <> 0) x`);
  return r.rows[0]!.n;
}

/** Stacks must equal ledger sums for every non-system holder. */
export async function stackMismatches(t: TestApp): Promise<number> {
  const r = await t.handle.db.execute<{ n: number }>(sql`
    select count(*)::int as n from (
      select l.season_id, l.holder, l.item_key, sum(l.delta) as s
      from ledger_entries l where l.instance_id is null and l.holder not like 'sys:%'
      group by 1, 2, 3) led
    full outer join inventory_stacks st
      on st.season_id = led.season_id and st.holder = led.holder and st.item_key = led.item_key
    where coalesce(led.s, 0) <> coalesce(st.qty, 0)`);
  return r.rows[0]!.n;
}
