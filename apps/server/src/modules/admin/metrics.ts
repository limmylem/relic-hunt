import { sql } from 'drizzle-orm';
import type { AppCtx } from '../../context';
import { currentSeason } from '../seasons/service';
import { clock } from '../../lib/clock';

/** Operational metrics: activity, economy and season pacing. */
export async function metrics(ctx: AppCtx) {
  const season = await currentSeason(ctx.db);
  if (!season) return { season: null };
  const now = clock.now();
  const day = new Date(now.getTime() - 86_400_000);
  const r = await ctx.db.execute<Record<string, unknown>>(sql`
    select
      (select count(*)::int from players where season_id = ${season.id}) as players,
      (select count(distinct player_id)::int from action_queue where season_id = ${season.id} and created_at > ${day}) as active_players_24h,
      (select count(*)::int from trades where season_id = ${season.id} and status = 'completed' and closed_at > ${day}) as trades_24h,
      (select count(*)::int from market_fills where season_id = ${season.id} and created_at > ${day}) as fills_24h,
      (select coalesce(sum(qty), 0)::int from inventory_stacks where season_id = ${season.id} and item_key = 'gold' and holder not like 'sys:%') as gold_supply,
      (select coalesce(sum(delta), 0)::int from ledger_entries where season_id = ${season.id} and item_key = 'gold' and holder = 'sys:burn') as gold_burned,
      (select coalesce(-sum(delta), 0)::int from ledger_entries where season_id = ${season.id} and item_key = 'gold' and holder in ('sys:npc', 'sys:grant')) as gold_net_faucet,
      (select count(*)::int from item_instances i join item_types t on t.season_id = i.season_id and t.key = i.item_key and t.tier = 3 where i.season_id = ${season.id}) as components_crafted,
      (select count(*)::int from alerts where not acknowledged) as open_alerts,
      (select count(*)::int from reports where status = 'open') as open_reports,
      (select coalesce(json_object_agg(role, n), '{}'::json) from (select role, count(*)::int as n from players where season_id = ${season.id} group by role) x) as players_by_role`);
  const days = season.liveAt
    ? ((now.getTime() - season.liveAt.getTime()) * season.timeMultiplier) / 86_400_000
    : 0;
  return {
    season: {
      id: season.id,
      number: season.number,
      status: season.status,
      gameDaysLive: Math.round(days * 100) / 100,
      antiStallTier: season.antiStallTier,
      wsClients: ctx.hub.size,
    },
    ...r.rows[0],
  };
}
