import { sql } from 'drizzle-orm';
import { gameConfig } from '@relic/shared';
import type { DbOrTx } from '../../db/tx';

export interface Contender {
  kind: 'player' | 'guild';
  id: string;
  name: string;
  role?: string;
  guildTag?: string | null;
  components: number;
  componentKeys: string[];
}

/**
 * Relic progress: distinct components held. A player's count includes
 * components they hold directly or have locked in an active ritual. A guild's
 * count unions its members' holdings and its vault.
 */
export async function trackerData(db: DbOrTx, seasonId: string, topN = gameConfig.tracker.topN) {
  const playerRows = await db.execute<{
    player_id: string;
    name: string;
    anon: boolean;
    role: string;
    guild_tag: string | null;
    keys: string[];
  }>(sql`
    with held as (
      select case when i.holder like 'p:%' then substr(i.holder, 3)
                  when i.holder like 'e:ritual:%' then (select r.player_id::text from rituals r where 'e:ritual:' || r.id::text = i.holder)
             end as player_id, i.item_key
      from item_instances i
      join item_types t on t.season_id = i.season_id and t.key = i.item_key and t.tier = 3
      where i.season_id = ${seasonId} and (i.holder like 'p:%' or i.holder like 'e:ritual:%'))
    select h.player_id, u.display_name as name, u.anonymous_on_tracker as anon, p.role,
           g.tag as guild_tag, array_agg(distinct h.item_key) as keys
    from held h
    join players p on p.id::text = h.player_id
    join users u on u.id = p.user_id
    left join guilds g on g.id = p.guild_id
    group by 1, 2, 3, 4, 5
    order by count(distinct h.item_key) desc, min(h.player_id)
    limit ${topN}`);

  const guildRows = await db.execute<{
    guild_id: string;
    name: string;
    tag: string;
    keys: string[];
  }>(sql`
    with held as (
      select coalesce(p.guild_id, case when i.holder like 'g:%' then substr(i.holder, 3)::uuid end) as guild_id, i.item_key
      from item_instances i
      join item_types t on t.season_id = i.season_id and t.key = i.item_key and t.tier = 3
      left join players p on i.holder = 'p:' || p.id::text
      where i.season_id = ${seasonId} and (i.holder like 'p:%' or i.holder like 'g:%'))
    select h.guild_id, g.name, g.tag, array_agg(distinct h.item_key) as keys
    from held h join guilds g on g.id = h.guild_id
    group by 1, 2, 3
    order by count(distinct h.item_key) desc
    limit ${topN}`);

  const players: Contender[] = playerRows.rows.map((r) => ({
    kind: 'player',
    id: r.anon ? 'anonymous' : r.player_id,
    name: r.anon ? 'A hidden contender' : r.name,
    role: r.role,
    guildTag: r.anon ? null : r.guild_tag,
    components: r.keys.length,
    componentKeys: r.keys,
  }));
  const guilds: Contender[] = guildRows.rows.map((r) => ({
    kind: 'guild',
    id: r.guild_id,
    name: r.name,
    guildTag: r.tag,
    components: r.keys.length,
    componentKeys: r.keys,
  }));
  const [{ crafted } = { crafted: 0 }] = (
    await db.execute<{ crafted: number }>(sql`
      select count(*)::int as crafted from item_instances i
      join item_types t on t.season_id = i.season_id and t.key = i.item_key and t.tier = 3
      where i.season_id = ${seasonId}`)
  ).rows;
  return { players, guilds, componentsCrafted: crafted };
}
