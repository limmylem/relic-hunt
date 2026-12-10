import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ROLES, RAW_RESOURCES, REGIONS, type Role } from '@relic/shared';
import {
  api,
  useAction,
  useMe,
  useMeta,
  useNow,
  usePlayer,
  useSeason,
  useItems,
} from '../lib/hooks';
import { duration } from '../lib/format';
import type { Action, PlayerState, PublicSeason } from '../lib/types';
import {
  Empty,
  ErrorBox,
  ItemLabel,
  Loading,
  Meter,
  PageTitle,
  RelicPips,
  Section,
} from '../components/ui';

export function Play() {
  const season = useSeason();
  const player = usePlayer();
  if (season.isLoading || player.isLoading) return <Loading />;
  if (player.error) return <ErrorBox error={player.error} />;
  const s = season.data?.season;
  if (!s)
    return (
      <Empty title="No season is running yet">Check back soon, or watch the hall of fame.</Empty>
    );
  if (!player.data?.player) return <Onboarding season={s} />;
  return <Dashboard season={s} state={player.data} />;
}

function Onboarding({ season }: { season: PublicSeason }) {
  const meta = useMeta();
  const me = useMe();
  const qc = useQueryClient();
  const [role, setRole] = useState<Role | null>(null);
  const [region, setRegion] = useState('crossroads');
  const join = useAction((v: { role: Role; region: string }) => api.post('/api/season/join', v), {
    invalidate: [['player'], ['me'], ['catalogue']],
    success: 'Welcome to the race!',
  });
  const joinable = ['registration', 'live', 'ritual'].includes(season.status);
  if (!meta.data) return <Loading />;
  return (
    <div>
      <PageTitle
        title={`Join Season ${season.number}`}
        sub={
          <>
            The world is racing to forge <span className="text-gold-400">{season.relic.name}</span>.
            Choose your role for this season.
          </>
        }
      />
      {me.data?.pendingInvite && (
        <p className="mb-4 rounded-xl bg-moss-500/15 p-3 text-sm text-moss-500">
          Invite code {me.data.pendingInvite} will be applied: you and your friend both get bonus
          energy after your first action.
        </p>
      )}
      {!joinable && (
        <Empty title="Registration is not open">
          Season {season.number} opens {new Date(season.registrationAt).toLocaleString()}.
        </Empty>
      )}
      <fieldset className="grid gap-3 sm:grid-cols-2" disabled={!joinable}>
        <legend className="sr-only">Role</legend>
        {ROLES.map((r) => {
          const def = meta.data.roles[r];
          const raws = RAW_RESOURCES.filter((x) => x.role === r)
            .map((x) => x.name)
            .join(', ');
          return (
            <label
              key={r}
              className={`card cursor-pointer transition ${role === r ? 'border-gold-400 ring-1 ring-gold-400' : 'hover:border-ink-600'}`}
            >
              <input
                type="radio"
                name="role"
                value={r}
                className="sr-only"
                onChange={() => setRole(r)}
              />
              <div className="flex items-baseline justify-between">
                <h2 className="text-lg font-semibold">{def.name}</h2>
                <span className="text-xs text-mist-500">
                  {season.relic.components.filter((c) => c.role === r).length} component(s)
                </span>
              </div>
              <p className="mt-1 text-sm text-mist-400">{def.blurb}</p>
              <p className="mt-2 text-xs text-parchment-300">Gathers: {raws}</p>
              <p className="mt-1 text-xs text-gold-400">Perk: {def.perk}</p>
            </label>
          );
        })}
      </fieldset>
      <div className="mt-4 max-w-sm">
        <label className="label" htmlFor="region">
          Starting region
        </label>
        <select
          id="region"
          className="input"
          value={region}
          onChange={(e) => setRegion(e.target.value)}
        >
          {REGIONS.map((r) => (
            <option key={r.key} value={r.key}>
              {r.name}
            </option>
          ))}
        </select>
      </div>
      <p className="mt-4 text-sm text-mist-400">
        You can change role once this season, at a high energy cost.
      </p>
      <button
        className="btn-primary mt-4 px-8"
        disabled={!role || join.isPending || !joinable}
        onClick={() =>
          role && join.mutate({ role, region }, { onSuccess: () => void qc.invalidateQueries() })
        }
      >
        {join.isPending ? 'Joining…' : 'Join the season'}
      </button>
    </div>
  );
}

function ActionRow({ a, now, cancellable }: { a: Action; now: number; cancellable: boolean }) {
  const items = useItems();
  const cancel = useAction(() => api.del(`/api/actions/${a.id}`), {
    success: 'Cancelled and refunded',
  });
  const start = new Date(a.startsAt).getTime();
  const end = new Date(a.endsAt).getTime();
  const active = start <= now;
  const label =
    a.kind === 'gather'
      ? `Gathering ${items.name(a.params.raw ?? '')}`
      : `Crafting ${items.name(a.params.output ?? '')}`;
  return (
    <li className="rounded-xl bg-ink-800 p-3">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className={active ? 'text-parchment-100' : 'text-mist-400'}>{label}</span>
        <span className="tabular-nums text-mist-400">
          {active ? duration(end - now) : `starts in ${duration(start - now)}`}
        </span>
      </div>
      {active && (
        <div className="mt-2">
          <Meter value={now - start} max={end - start} label={label} color="bg-sky-400" />
        </div>
      )}
      {cancellable && !active && (
        <button
          className="mt-2 text-xs text-ember-500 hover:underline"
          onClick={() => cancel.mutate(undefined)}
        >
          Cancel and refund
        </button>
      )}
    </li>
  );
}

function Dashboard({ season, state }: { season: PublicSeason; state: PlayerState }) {
  const meta = useMeta();
  const items = useItems();
  const now = useNow();
  const p = state.player!;
  const role = meta.data?.roles[p.role];
  const myRaws = RAW_RESOURCES.filter((r) => r.role === p.role);
  const region = REGIONS.find((r) => r.key === p.region);
  const gather = useAction((raw: string) => api.post('/api/actions/gather', { raw }), {
    success: 'Gathering started',
  });
  const daily = useAction(() => api.post<{ granted: number }>('/api/player/daily'), {
    success: (r) => (r.granted ? `+${r.granted} energy` : 'Already claimed today'),
  });
  const ritual = useAction(() => api.post('/api/ritual/start'), {
    invalidate: [['player'], ['season'], ['spectate']],
    success: 'The ritual has begun!',
  });
  const held = new Set(state.inventory.instances.map((i) => i.itemKey));
  const have = season.relic.components.filter((c) => held.has(c.key)).length;
  const queueFull = state.actions.pending.length >= 1 + Number(meta.data?.config.queueSize ?? 3);
  const playable = season.status === 'live' || season.status === 'ritual';
  const overCapacity = p.used >= p.capacity;

  return (
    <div className="space-y-4">
      <PageTitle
        title={season.relic.name}
        sub={
          <>
            Season {season.number} · You are a <span className="text-gold-400">{role?.name}</span>{' '}
            in {region?.name}
          </>
        }
        right={
          <div className="text-right">
            <RelicPips have={have} />
            <p className="mt-1 text-xs text-mist-400">{have}/7 components in hand</p>
          </div>
        }
      />
      {season.status === 'registration' && (
        <div className="card text-sm">
          Registration is open. The race begins in{' '}
          <strong>{duration(new Date(season.startsAt).getTime() - now)}</strong>.
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Section
          title="Energy"
          right={
            p.canClaimDaily && (
              <button className="btn-ghost text-gold-400" onClick={() => daily.mutate(undefined)}>
                Claim daily bonus
              </button>
            )
          }
        >
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-bold tabular-nums">{p.energy.energy}</span>
            <span className="text-sm text-mist-400">
              / {p.energy.max}
              {p.energy.bonus > 0 && (
                <span className="ml-2 text-moss-500">+{p.energy.bonus} catch-up bonus</span>
              )}
            </span>
          </div>
          <div className="mt-2">
            <Meter value={p.energy.energy} max={p.energy.max} label="Energy" />
          </div>
          <p className="mt-2 text-xs text-mist-500">
            {p.energy.nextPointInMs === null
              ? 'Full: energy does not build up past the max, so spend it.'
              : `+1 in ${duration(p.energy.nextPointInMs)}`}
          </p>
        </Section>

        <Section
          title="Gather"
          right={
            <Link to="/world" className="text-xs text-mist-400 hover:underline">
              Change region
            </Link>
          }
        >
          {overCapacity && (
            <p className="mb-2 text-sm text-ember-500">
              Inventory full ({p.used}/{p.capacity}). Sell or upgrade storage.
            </p>
          )}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 md:grid-cols-1 lg:grid-cols-3">
            {myRaws.map((r) => {
              const bonus = region?.yieldBonus[r.key] ?? 1;
              return (
                <button
                  key={r.key}
                  className="btn-ghost justify-between"
                  disabled={
                    !playable ||
                    queueFull ||
                    overCapacity ||
                    p.energy.total < 10 ||
                    gather.isPending
                  }
                  onClick={() => gather.mutate(r.key)}
                >
                  <span>{r.name}</span>
                  {bonus !== 1 && (
                    <span className={`text-xs ${bonus > 1 ? 'text-moss-500' : 'text-ember-500'}`}>
                      ×{bonus}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-mist-500">
            {p.role === 'trader'
              ? 'Trade runs take a little longer but bring back more.'
              : 'Each gather costs energy and takes a few minutes.'}{' '}
            Rare finds happen at random.
          </p>
        </Section>
      </div>

      <Section
        title="Action queue"
        right={
          <span className="text-xs text-mist-400">
            {state.actions.pending.length}/{1 + Number(meta.data?.config.queueSize ?? 3)}
          </span>
        }
      >
        {state.actions.pending.length === 0 ? (
          <Empty title="Nothing running">
            Queue a gather above or{' '}
            <Link className="text-gold-400 underline" to="/craft">
              craft something
            </Link>
            .
          </Empty>
        ) : (
          <ul className="space-y-2">
            {state.actions.pending.map((a, i) => (
              <ActionRow
                key={a.id}
                a={a}
                now={now}
                cancellable={i === state.actions.pending.length - 1}
              />
            ))}
          </ul>
        )}
        {state.actions.recent.length > 0 && (
          <div className="mt-4">
            <h3 className="label">Recent results</h3>
            <ul className="space-y-1 text-sm">
              {state.actions.recent.slice(0, 5).map((a) => (
                <li key={a.id} className="flex flex-wrap gap-2">
                  <span className="text-mist-500">
                    {a.kind === 'gather'
                      ? 'Gathered'
                      : a.result?.success
                        ? 'Crafted'
                        : 'Craft failed, got back'}
                  </span>
                  {(a.result?.items ?? a.result?.refunds ?? []).map((d) => (
                    <ItemLabel key={d.item} itemKey={d.item} qty={d.qty} />
                  ))}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>

      <div className="grid gap-4 md:grid-cols-2">
        <Section title="The seven components">
          <ul className="space-y-1.5 text-sm">
            {season.relic.components.map((c) => (
              <li key={c.key} className="flex items-center justify-between gap-2">
                <span className={held.has(c.key) ? 'text-gold-400' : 'text-mist-400'}>
                  {held.has(c.key) ? '◆' : '◇'} {c.name}
                </span>
                <span className="chip">{meta.data?.roles[c.role].name}</span>
              </li>
            ))}
          </ul>
          {have === 7 && season.status === 'live' && (
            <button
              className="btn-primary mt-4 w-full"
              onClick={() =>
                confirm(
                  `Begin the ritual? It locks all 7 components and costs ${meta.data?.config.altarGold} Gold and ${meta.data?.config.altarEnergy} energy. The whole world will see a ${meta.data?.config.ritualMinutes}-minute countdown.`,
                ) && ritual.mutate(undefined)
              }
            >
              Begin the ritual at the Altar
            </button>
          )}
          <p className="mt-3 text-xs text-mist-500">
            Components are made by different roles. Trade, join a guild, and follow the clues.
          </p>
        </Section>
        <Section title="Bring friends">
          <p className="text-sm text-parchment-300">
            Your invite code gives you both bonus energy once they finish their first action.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <code className="rounded-lg bg-ink-800 px-3 py-2 font-mono text-gold-400">
              {p.inviteCode}
            </code>
            <button
              className="btn-ghost"
              onClick={() =>
                void navigator.clipboard?.writeText(
                  `${location.origin}/login?invite=${p.inviteCode}`,
                )
              }
            >
              Copy link
            </button>
          </div>
          <p className="mt-4 text-sm">
            <Link to="/inventory" className="text-gold-400 hover:underline">
              Inventory
            </Link>{' '}
            · {state.inventory.gold} Gold · {p.used}/{p.capacity} slots
          </p>
          <p className="mt-1 text-xs text-mist-500">{items.map.size} items known this season</p>
        </Section>
      </div>
    </div>
  );
}
