import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, useAction, useMe, usePlayer, useSeason } from '../lib/hooks';
import {
  ErrorBox,
  ItemLabel,
  Loading,
  PageTitle,
  PlayerLink,
  RelicPips,
  Section,
  Empty,
} from '../components/ui';
import { LinePicker, toApi, type Line } from '../components/LinePicker';
import type { Inventory } from '../lib/types';
import type { Role } from '@relic/shared';

interface Member {
  playerId: string;
  rank: 'leader' | 'officer' | 'member';
  name: string;
  role: Role;
  components: string[];
  userId?: string;
}
interface GuildsResp {
  guilds: { id: string; name: string; tag: string; description: string; members: number }[];
  mine: {
    guild: { id: string; name: string; tag: string; description: string };
    members: Member[];
    vault: Inventory;
    progress: string[];
    auditLog: { id: string; name: string; itemKey: string; qty: number; createdAt: string }[];
  } | null;
  invites: { id: string; guildName: string; guildTag: string; expiresAt: string }[];
}

export function Guild() {
  const q = useQuery({ queryKey: ['guilds'], queryFn: () => api.get<GuildsResp>('/api/guilds') });
  const inv = { invalidate: [['guilds'], ['player']] };
  const [form, setForm] = useState({ name: '', tag: '', description: '' });
  const create = useAction(() => api.post('/api/guilds', form), {
    ...inv,
    success: 'Guild founded',
  });
  const respond = useAction(
    (v: { id: string; a: 'accept' | 'decline' }) => api.post(`/api/guilds/invites/${v.id}/${v.a}`),
    { ...inv, success: 'Done' },
  );
  const player = usePlayer();
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data!;
  if (!player.data?.player)
    return (
      <Empty title="Join the season first">
        <Link className="underline" to="/play">
          Play
        </Link>
      </Empty>
    );
  if (d.mine) return <MyGuild g={d.mine} />;
  return (
    <div className="space-y-4">
      <PageTitle
        title="Guilds"
        sub="Guilds pool resources in a shared vault and race together. One winner gets the Relic; every member who contributed is honoured."
      />
      {d.invites.length > 0 && (
        <Section title="Invitations">
          <ul className="space-y-2">
            {d.invites.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-2">
                <span>
                  [{i.guildTag}] {i.guildName}
                </span>
                <span className="flex gap-2">
                  <button
                    className="btn-primary"
                    onClick={() => respond.mutate({ id: i.id, a: 'accept' })}
                  >
                    Join
                  </button>
                  <button
                    className="btn-ghost"
                    onClick={() => respond.mutate({ id: i.id, a: 'decline' })}
                  >
                    Decline
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title="Found a guild">
        <form
          className="grid gap-3 sm:grid-cols-[1fr_8rem]"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(undefined);
          }}
        >
          <label>
            <span className="label">Name</span>
            <input
              className="input"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
              minLength={3}
              maxLength={24}
            />
          </label>
          <label>
            <span className="label">Tag</span>
            <input
              className="input uppercase"
              value={form.tag}
              onChange={(e) => setForm({ ...form, tag: e.target.value })}
              required
              minLength={2}
              maxLength={5}
            />
          </label>
          <label className="sm:col-span-2">
            <span className="label">Description</span>
            <input
              className="input"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              maxLength={280}
            />
          </label>
          <button className="btn-primary sm:col-span-2" disabled={create.isPending}>
            Found guild
          </button>
        </form>
      </Section>
      <Section title="Guilds this season">
        {d.guilds.length === 0 ? (
          <Empty title="No guilds yet" />
        ) : (
          <ul className="space-y-2 text-sm">
            {d.guilds.map((g) => (
              <li key={g.id} className="flex justify-between">
                <span>
                  <span className="text-gold-400">[{g.tag}]</span> {g.name}{' '}
                  <span className="text-mist-500">{g.description}</span>
                </span>
                <span className="text-mist-400">{g.members} members</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-mist-500">
          Ask a guild leader or officer to invite you by name.
        </p>
      </Section>
    </div>
  );
}

function MyGuild({ g }: { g: NonNullable<GuildsResp['mine']> }) {
  const me = useMe();
  const player = usePlayer();
  const season = useSeason();
  const inv = { invalidate: [['guilds'], ['player']] };
  const [invitee, setInvitee] = useState('');
  const [dep, setDep] = useState<Line[]>([]);
  const [wd, setWd] = useState<Line[]>([]);
  const invite = useAction(() => api.post('/api/guilds/invite', { playerName: invitee }), {
    ...inv,
    success: 'Invitation sent',
  });
  const leave = useAction(() => api.post('/api/guilds/leave'), {
    ...inv,
    success: 'You left the guild',
  });
  const kick = useAction((playerId: string) => api.post('/api/guilds/kick', { playerId }), {
    ...inv,
    success: 'Removed',
  });
  const rank = useAction(
    (v: { playerId: string; rank: 'officer' | 'member' }) => api.post('/api/guilds/rank', v),
    { ...inv, success: 'Rank changed' },
  );
  const vault = useAction(
    (v: { dir: 'deposit' | 'withdraw'; line: Line }) =>
      api.post(`/api/guilds/vault/${v.dir}`, { line: toApi(v.line) }),
    { ...inv, success: 'Vault updated' },
  );
  const myRank = g.members.find((m) => m.userId === me.data?.user?.id)?.rank ?? 'member';
  const lead = myRank === 'leader';
  const staff = lead || myRank === 'officer';
  const comps = season.data?.season?.relic.components ?? [];
  const have = new Set([...g.progress, ...g.vault.instances.map((i) => i.itemKey)]);

  return (
    <div className="space-y-4">
      <PageTitle
        title={`[${g.guild.tag}] ${g.guild.name}`}
        sub={g.guild.description}
        right={
          <div className="text-right">
            <RelicPips have={comps.filter((c) => have.has(c.key)).length} />
            <p className="text-xs text-mist-400">guild components</p>
          </div>
        }
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Section title={`Members (${g.members.length})`}>
          <ul className="space-y-2 text-sm">
            {g.members.map((m) => (
              <li key={m.playerId} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <PlayerLink name={m.name} /> <span className="chip">{m.rank}</span>{' '}
                  <span className="text-mist-500">{m.role}</span>
                </span>
                <span className="flex gap-2 text-xs">
                  {m.components.length > 0 && (
                    <span className="text-gold-400">{m.components.length}◆</span>
                  )}
                  {lead && m.rank !== 'leader' && (
                    <button
                      className="text-sky-400 hover:underline"
                      onClick={() =>
                        rank.mutate({
                          playerId: m.playerId,
                          rank: m.rank === 'officer' ? 'member' : 'officer',
                        })
                      }
                    >
                      {m.rank === 'officer' ? 'Demote' : 'Promote'}
                    </button>
                  )}
                  {staff && m.rank === 'member' && (
                    <button
                      className="text-ember-500 hover:underline"
                      onClick={() => confirm(`Remove ${m.name}?`) && kick.mutate(m.playerId)}
                    >
                      Kick
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {staff && (
            <form
              className="mt-4 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                invite.mutate(undefined, { onSuccess: () => setInvitee('') });
              }}
            >
              <input
                className="input"
                placeholder="Player name"
                value={invitee}
                onChange={(e) => setInvitee(e.target.value)}
                aria-label="Player to invite"
              />
              <button className="btn-ghost">Invite</button>
            </form>
          )}
          <button
            className="mt-4 text-xs text-ember-500 hover:underline"
            onClick={() =>
              confirm('Leave the guild? Anything you put in the vault stays there.') &&
              leave.mutate(undefined)
            }
          >
            Leave guild
          </button>
        </Section>
        <Section
          title="Vault"
          right={
            <Link to="/chat?channel=guild" className="text-xs text-sky-400 hover:underline">
              Guild chat
            </Link>
          }
        >
          <p className="text-sm">{g.vault.gold} Gold</p>
          <ul className="mt-2 space-y-1 text-sm">
            {g.vault.stacks.map((s) => (
              <li key={s.itemKey}>
                <ItemLabel itemKey={s.itemKey} qty={s.qty} condition={s.condition} />
              </li>
            ))}
            {g.vault.instances.map((i) => (
              <li key={i.id}>
                <ItemLabel itemKey={i.itemKey} condition={i.condition} />
              </li>
            ))}
          </ul>
          <div className="mt-4 space-y-4">
            <div>
              <LinePicker
                label="Deposit"
                lines={dep}
                onChange={setDep}
                inventory={player.data?.inventory}
                max={1}
              />
              <button
                className="btn-ghost mt-2"
                disabled={dep.length !== 1}
                onClick={() =>
                  vault.mutate({ dir: 'deposit', line: dep[0]! }, { onSuccess: () => setDep([]) })
                }
              >
                Deposit
              </button>
            </div>
            {staff && (
              <div>
                <LinePicker
                  label="Withdraw"
                  lines={wd}
                  onChange={setWd}
                  inventory={g.vault}
                  max={1}
                />
                <button
                  className="btn-ghost mt-2"
                  disabled={wd.length !== 1}
                  onClick={() =>
                    vault.mutate({ dir: 'withdraw', line: wd[0]! }, { onSuccess: () => setWd([]) })
                  }
                >
                  Withdraw
                </button>
              </div>
            )}
          </div>
        </Section>
      </div>
      <Section title="Vault log">
        {g.auditLog.length === 0 ? (
          <Empty title="No vault activity yet" />
        ) : (
          <ul className="space-y-1 text-sm">
            {g.auditLog.map((l) => (
              <li key={l.id}>
                <span className="text-mist-400">{new Date(l.createdAt).toLocaleString()}</span>{' '}
                {l.name} {l.qty > 0 ? 'deposited' : 'withdrew'}{' '}
                <ItemLabel itemKey={l.itemKey} qty={Math.abs(l.qty)} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
