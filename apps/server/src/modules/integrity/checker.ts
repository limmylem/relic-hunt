import { eq, sql } from 'drizzle-orm';
import type { AppCtx } from '../../context';
import { alerts, auditLog, seasons } from '../../db/schema';
import { withTx } from '../../db/tx';

export interface InvariantResult {
  name: string;
  ok: boolean;
  violations: number;
  sample: unknown[];
}

/** Each check returns offending rows (empty = OK). All read-only SQL. */
const CHECKS: Record<string, (seasonId: string) => ReturnType<typeof sql>> = {
  no_negative_balances: (s) => sql`
    select holder, item_key, qty from inventory_stacks where season_id = ${s} and qty < 0 limit 20`,

  stacks_match_ledger: (s) => sql`
    select coalesce(led.holder, st.holder) as holder, coalesce(led.item_key, st.item_key) as item_key,
           coalesce(led.s, 0) as ledger, coalesce(st.qty, 0) as stack
    from (select holder, item_key, sum(delta) as s from ledger_entries
          where season_id = ${s} and instance_id is null and holder not like 'sys:%' group by 1, 2) led
    full outer join (select holder, item_key, qty from inventory_stacks where season_id = ${s}) st
      on st.holder = led.holder and st.item_key = led.item_key
    where coalesce(led.s, 0) <> coalesce(st.qty, 0) limit 20`,

  ledger_tx_balanced: (s) => sql`
    select tx_id, item_key, sum(delta) as s from ledger_entries where season_id = ${s}
    group by tx_id, item_key, instance_id having sum(delta) <> 0 limit 20`,

  instance_single_owner: (s) => sql`
    select i.id, i.holder, owners.holders from item_instances i
    left join (select instance_id, array_agg(holder) filter (where s = 1) as holders,
                      bool_or(s not in (0, 1)) as bad
               from (select instance_id, holder, sum(delta) as s from ledger_entries
                     where season_id = ${s} and instance_id is not null and holder not like 'sys:%' group by 1, 2) x
               group by instance_id) owners on owners.instance_id = i.id
    where i.season_id = ${s}
      and (owners.instance_id is null or owners.bad or cardinality(owners.holders) <> 1
           or owners.holders[1] <> i.holder)
    limit 20`,

  component_provenance: (s) => sql`
    select i.id, i.item_key from item_instances i
    join item_types t on t.season_id = i.season_id and t.key = i.item_key and t.tier = 3
    where i.season_id = ${s}
      and (jsonb_array_length(i.provenance) = 0
           or i.provenance -> (jsonb_array_length(i.provenance) - 1) ->> 'holder' <> i.holder
           or not exists (select 1 from ledger_entries l where l.instance_id = i.id
                          and l.reason in ('craft', 'admin_grant') and l.delta = 1))
    limit 20`,

  closed_escrows_empty: (s) => sql`
    select st.holder, st.item_key, st.qty from inventory_stacks st
    where st.season_id = ${s} and st.qty <> 0 and (
      (st.holder like 'e:order:%' and exists (select 1 from market_orders o
          where 'e:order:' || o.id::text = st.holder and o.status <> 'open'))
      or (st.holder like 'e:trade:%' and exists (select 1 from trades t
          where 'e:trade:' || t.id::text = st.holder and t.status <> 'open')))
    limit 20`,
};

export async function runInvariants(ctx: AppCtx, seasonId: string): Promise<InvariantResult[]> {
  const results: InvariantResult[] = [];
  for (const [name, q] of Object.entries(CHECKS)) {
    const res = await ctx.db.execute(q(seasonId));
    results.push({
      name,
      ok: res.rows.length === 0,
      violations: res.rows.length,
      sample: res.rows.slice(0, 5),
    });
  }
  return results;
}

/** Run all checks; on failure record an alert and pause the season. */
export async function checkAndPause(
  ctx: AppCtx,
  seasonId: string,
): Promise<{ ok: boolean; results: InvariantResult[] }> {
  const results = await runInvariants(ctx, seasonId);
  const failed = results.filter((r) => !r.ok);
  if (failed.length === 0) return { ok: true, results };
  const message = `Invariant check failed: ${failed.map((f) => f.name).join(', ')}`;
  ctx.log.error({ failed }, message);
  await withTx(ctx.db, async (tx) => {
    await tx.insert(alerts).values({ kind: 'invariant', message, data: { failed } });
    await tx
      .insert(auditLog)
      .values({
        action: 'season.auto_pause',
        target: seasonId,
        data: { failed: failed.map((f) => f.name) },
      });
    const [s] = await tx.select().from(seasons).where(eq(seasons.id, seasonId)).for('update');
    if (s && ['live', 'ritual', 'registration'].includes(s.status)) {
      await tx
        .update(seasons)
        .set({ status: 'paused', statusBeforePause: s.status, pausedReason: message })
        .where(eq(seasons.id, seasonId));
    }
  });
  ctx.hub.broadcast({ type: 'season' });
  return { ok: false, results };
}
