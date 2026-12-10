import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ROLES, type Role } from '@relic/shared';
import { api, useAction, useMe, useMeta, usePlayer } from '../lib/hooks';
import { Loading, PageTitle, Section } from '../components/ui';

interface Cos {
  id: string;
  name: string;
  kind: string;
  description: string;
  equipped: boolean;
  source: string;
}

export function Settings() {
  const me = useMe();
  const meta = useMeta();
  const player = usePlayer();
  const qc = useQueryClient();
  const nav = useNavigate();
  const u = me.data?.user;
  const [name, setName] = useState(u?.displayName ?? '');
  const [bio, setBio] = useState(u?.bio ?? '');
  const [role, setRole] = useState<Role | ''>('');
  const cos = useQuery({
    queryKey: ['cosmetics'],
    queryFn: () => api.get<{ mine: Cos[]; monetisation: boolean }>('/api/cosmetics'),
  });
  const save = useAction(
    (v: { displayName?: string; bio?: string; anonymousOnTracker?: boolean }) =>
      api.patch('/api/me', v),
    { invalidate: [['me']], success: 'Saved' },
  );
  const equip = useAction(
    (v: { id: string; equipped: boolean }) =>
      api.post(`/api/cosmetics/${v.id}/equip`, { equipped: v.equipped }),
    { invalidate: [['cosmetics']], success: 'Updated' },
  );
  const changeRole = useAction(() => api.post('/api/player/role', { role }), {
    invalidate: [['player'], ['catalogue']],
    success: 'Role changed',
  });
  const logout = useAction(() => api.post('/api/auth/logout'), { invalidate: [] });
  const del = useAction(() => api.del('/api/account'), { invalidate: [] });
  if (!u) return <Loading />;
  const done = () => {
    qc.clear();
    nav('/');
  };

  return (
    <div className="space-y-4">
      <PageTitle title="Settings" />
      <Section title="Profile">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ displayName: name, bio });
          }}
        >
          <label className="block">
            <span className="label">Display name</span>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              minLength={3}
              maxLength={24}
            />
          </label>
          <label className="block">
            <span className="label">Bio</span>
            <textarea
              className="input"
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={280}
            />
          </label>
          <button className="btn-primary">Save profile</button>
        </form>
        <label className="mt-4 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={u.anonymousOnTracker}
            onChange={(e) => save.mutate({ anonymousOnTracker: e.target.checked })}
          />
          Hide my name on the public race tracker
        </label>
      </Section>

      {player.data?.player && (
        <Section title="Change role">
          <p className="text-sm text-mist-400">
            Allowed once per season. Costs {String(meta.data?.config.roleChangeEnergy)} energy and{' '}
            {String(meta.data?.config.roleChangeGold)} Gold. Items you hold stay yours.
          </p>
          <div className="mt-3 flex gap-2">
            <select
              className="input"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              aria-label="New role"
              disabled={player.data.player.roleChanges > 0}
            >
              <option value="">Choose…</option>
              {ROLES.filter((r) => r !== player.data!.player!.role).map((r) => (
                <option key={r} value={r}>
                  {meta.data?.roles[r].name}
                </option>
              ))}
            </select>
            <button
              className="btn-ghost"
              disabled={!role || player.data.player.roleChanges > 0}
              onClick={() =>
                confirm('Change role? This cannot be undone this season.') &&
                changeRole.mutate(undefined)
              }
            >
              Change
            </button>
          </div>
        </Section>
      )}

      <Section title="Cosmetics">
        {cos.data?.mine.length ? (
          <ul className="space-y-2 text-sm">
            {cos.data.mine.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2">
                <span>
                  {c.name}{' '}
                  <span className="text-xs text-mist-500">
                    {c.kind} · {c.description}
                  </span>
                </span>
                <button
                  className="btn-ghost"
                  onClick={() => equip.mutate({ id: c.id, equipped: !c.equipped })}
                >
                  {c.equipped ? 'Unequip' : 'Equip'}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-mist-500">
            Earn titles and badges by winning or contributing to a Relic. Cosmetics never affect
            gameplay.
          </p>
        )}
      </Section>

      <Section title="Your data">
        <div className="flex flex-wrap gap-2">
          <a className="btn-ghost" href="/api/account/export" download="relic-hunt-export.json">
            Download my data
          </a>
          <button
            className="btn-ghost"
            onClick={() => logout.mutate(undefined, { onSuccess: done })}
          >
            Log out
          </button>
          <button
            className="btn-danger"
            onClick={() =>
              confirm(
                'Delete your account? Your name and personal data are removed. Game history stays anonymised. This cannot be undone.',
              ) && del.mutate(undefined, { onSuccess: done })
            }
          >
            Delete account
          </button>
        </div>
      </Section>
    </div>
  );
}
