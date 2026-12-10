import { useState, type ReactNode } from 'react';
import { NavLink, Route, Routes } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, useAction, useMe } from '../lib/hooks';
import { Empty, ErrorBox, Loading, PageTitle, Section } from '../components/ui';

/**
 * Admin console. Every action here goes through audited server routes; the
 * page only collects input and shows server state.
 */
const TABS = [
  'seasons',
  'simulate',
  'clues',
  'events',
  'announce',
  'metrics',
  'alerts',
  'reports',
  'users',
  'ledger',
  'audit',
] as const;

export default function Admin() {
  const me = useMe();
  if (!me.data?.user?.isAdmin) return <Empty title="Admins only" />;
  return (
    <div>
      <PageTitle title="Admin" />
      <nav className="mb-4 flex flex-wrap gap-1" aria-label="Admin sections">
        {TABS.map((t) => (
          <NavLink
            key={t}
            to={`/admin/${t}`}
            className={({ isActive }) => (isActive ? 'btn-primary' : 'btn-ghost')}
          >
            {t}
          </NavLink>
        ))}
      </nav>
      <Routes>
        <Route index element={<Seasons />} />
        <Route path="seasons" element={<Seasons />} />
        <Route path="simulate" element={<Simulate />} />
        <Route path="clues" element={<Clues />} />
        <Route path="events" element={<Events />} />
        <Route path="announce" element={<Announce />} />
        <Route path="metrics" element={<Fetch url="/api/admin/metrics" />} />
        <Route path="alerts" element={<Alerts />} />
        <Route path="reports" element={<Reports />} />
        <Route path="users" element={<Users />} />
        <Route path="ledger" element={<Ledger />} />
        <Route path="audit" element={<Fetch url="/api/admin/audit" />} />
      </Routes>
    </div>
  );
}

const Json = ({ data }: { data: unknown }) => (
  <pre className="max-h-[60vh] overflow-auto rounded-xl bg-ink-800 p-3 text-xs">
    {JSON.stringify(data, null, 2)}
  </pre>
);

function useAdminGet<T>(url: string) {
  return useQuery({ queryKey: ['admin', url], queryFn: () => api.get<T>(url) });
}

function Fetch({ url }: { url: string }) {
  const q = useAdminGet<unknown>(url);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  return <Json data={q.data} />;
}

const inv = { invalidate: [['admin'], ['season']] };

function Seasons() {
  const q = useAdminGet<{
    seasons: {
      id: string;
      number: number;
      name: string;
      status: string;
      startsAt: string;
      timeMultiplier: number;
      isMini: boolean;
      pausedReason: string | null;
      antiStallTier: number;
    }[];
  }>('/api/admin/seasons');
  const [form, setForm] = useState({
    name: '',
    seed: '',
    startsAt: '',
    timeMultiplier: '1',
    isMini: false,
  });
  const [graphId, setGraphId] = useState<string | null>(null);
  const [check, setCheck] = useState<unknown>(null);
  const create = useAction(
    () =>
      api.post('/api/admin/seasons', {
        name: form.name || undefined,
        seed: form.seed || undefined,
        startsAt: new Date(form.startsAt).toISOString(),
        timeMultiplier: Number(form.timeMultiplier),
        isMini: form.isMini,
      }),
    { ...inv, success: 'Season created' },
  );
  const op = useAction(
    (v: { id: string; op: string; body?: unknown }) =>
      api.post(`/api/admin/seasons/${v.id}/${v.op}`, v.body ?? {}),
    { ...inv, success: 'Done' },
  );
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  return (
    <div className="space-y-4">
      <Section title="Create a season">
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(undefined);
          }}
        >
          <label>
            <span className="label">Name (optional)</span>
            <input
              className="input"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label>
            <span className="label">Seed (optional, keep secret)</span>
            <input
              className="input"
              value={form.seed}
              onChange={(e) => setForm({ ...form, seed: e.target.value })}
            />
          </label>
          <label>
            <span className="label">Starts at</span>
            <input
              className="input"
              type="datetime-local"
              required
              value={form.startsAt}
              onChange={(e) => setForm({ ...form, startsAt: e.target.value })}
            />
          </label>
          <label>
            <span className="label">Time multiplier</span>
            <input
              className="input"
              type="number"
              min={1}
              max={1000}
              value={form.timeMultiplier}
              onChange={(e) => setForm({ ...form, timeMultiplier: e.target.value })}
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.isMini}
              onChange={(e) => setForm({ ...form, isMini: e.target.checked })}
            />{' '}
            Mini-season
          </label>
          <button className="btn-primary">Create</button>
        </form>
      </Section>
      <Section title="Seasons">
        <ul className="space-y-2 text-sm">
          {q.data!.seasons.map((s) => (
            <li key={s.id} className="rounded-xl bg-ink-800 p-3">
              <div className="flex flex-wrap justify-between gap-2">
                <span>
                  #{s.number} {s.name} <span className="chip">{s.status}</span> ×{s.timeMultiplier}{' '}
                  {s.isMini && <span className="chip">mini</span>}{' '}
                  {s.antiStallTier > 0 && (
                    <span className="chip">anti-stall {s.antiStallTier}</span>
                  )}
                </span>
                <span className="text-xs text-mist-500">
                  {new Date(s.startsAt).toLocaleString()}
                </span>
              </div>
              {s.pausedReason && <p className="text-xs text-ember-500">Paused: {s.pausedReason}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  className="btn-ghost"
                  onClick={() => setGraphId(graphId === s.id ? null : s.id)}
                >
                  Graph
                </button>
                <button
                  className="btn-ghost"
                  onClick={() => api.post(`/api/admin/seasons/${s.id}/invariants`).then(setCheck)}
                >
                  Check invariants
                </button>
                <button
                  className="btn-ghost"
                  onClick={() => {
                    const reason = prompt('Pause reason');
                    if (reason) op.mutate({ id: s.id, op: 'pause', body: { reason } });
                  }}
                >
                  Pause
                </button>
                <button className="btn-ghost" onClick={() => op.mutate({ id: s.id, op: 'resume' })}>
                  Resume
                </button>
                <button
                  className="btn-danger"
                  onClick={() =>
                    confirm(`Force-end season ${s.number} with no winner?`) &&
                    op.mutate({ id: s.id, op: 'end' })
                  }
                >
                  End
                </button>
              </div>
              {graphId === s.id && <Fetch url={`/api/admin/seasons/${s.id}/graph`} />}
            </li>
          ))}
        </ul>
        {check !== null && (
          <div className="mt-3">
            <h3 className="label">Invariant check</h3>
            <Json data={check} />
          </div>
        )}
      </Section>
    </div>
  );
}

function Simulate() {
  const [players, setPlayers] = useState('20');
  const [seed, setSeed] = useState('');
  const sim = useAction(
    () => api.post('/api/admin/simulate', { players: Number(players), seed: seed || undefined }),
    { invalidate: [] },
  );
  return (
    <Section title="Balance simulation">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          sim.mutate(undefined);
        }}
      >
        <label>
          <span className="label">Players</span>
          <input
            className="input w-24"
            type="number"
            min={4}
            max={200}
            value={players}
            onChange={(e) => setPlayers(e.target.value)}
          />
        </label>
        <label>
          <span className="label">Seed</span>
          <input className="input" value={seed} onChange={(e) => setSeed(e.target.value)} />
        </label>
        <button className="btn-primary" disabled={sim.isPending}>
          {sim.isPending ? 'Running…' : 'Run'}
        </button>
      </form>
      {sim.data !== undefined && (
        <div className="mt-3">
          <Json data={sim.data} />
        </div>
      )}
    </Section>
  );
}

function Clues() {
  const q = useAdminGet<{
    clues: {
      id: string;
      title: string;
      body: string;
      publishAt: string;
      publishedAt: string | null;
      revealsRecipe: string | null;
    }[];
  }>('/api/admin/clues');
  const [f, setF] = useState({ title: '', body: '', revealsRecipe: '', publishAt: '' });
  const add = useAction(
    () =>
      api.post('/api/admin/clues', {
        ...f,
        revealsRecipe: f.revealsRecipe || undefined,
        publishAt: new Date(f.publishAt).toISOString(),
      }),
    { ...inv, success: 'Clue scheduled' },
  );
  const del = useAction((id: string) => api.del(`/api/admin/clues/${id}`), {
    ...inv,
    success: 'Deleted',
  });
  return (
    <div className="space-y-4">
      <Section title="Schedule a clue">
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate(undefined);
          }}
        >
          <input
            className="input"
            placeholder="Title"
            value={f.title}
            onChange={(e) => setF({ ...f, title: e.target.value })}
            required
            aria-label="Title"
          />
          <textarea
            className="input"
            placeholder="Body"
            value={f.body}
            onChange={(e) => setF({ ...f, body: e.target.value })}
            required
            aria-label="Body"
          />
          <input
            className="input"
            placeholder="Reveals recipe (item key, optional)"
            value={f.revealsRecipe}
            onChange={(e) => setF({ ...f, revealsRecipe: e.target.value })}
            aria-label="Reveals recipe"
          />
          <input
            className="input"
            type="datetime-local"
            value={f.publishAt}
            onChange={(e) => setF({ ...f, publishAt: e.target.value })}
            required
            aria-label="Publish at"
          />
          <button className="btn-primary">Schedule</button>
        </form>
      </Section>
      <Section title="Clues">
        {q.isLoading ? (
          <Loading />
        ) : (
          <ul className="space-y-2 text-sm">
            {q.data?.clues.map((c) => (
              <li key={c.id} className="flex justify-between gap-2">
                <span>
                  <strong>{c.title}</strong> {c.revealsRecipe && <code>{c.revealsRecipe}</code>}{' '}
                  <span className="text-xs text-mist-500">
                    {c.publishedAt ? 'published' : `at ${new Date(c.publishAt).toLocaleString()}`}
                  </span>
                </span>
                {!c.publishedAt && (
                  <button className="text-xs text-ember-500" onClick={() => del.mutate(c.id)}>
                    Delete
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function Events() {
  const q = useAdminGet<{
    events: { id: string; kind: string; title: string; startsAt: string; endsAt: string }[];
  }>('/api/admin/events');
  const [kind, setKind] = useState('yield_boost');
  const add = useAction(() => api.post('/api/admin/events', { kind }), {
    ...inv,
    success: 'Event created',
  });
  const end = useAction((id: string) => api.del(`/api/admin/events/${id}`), {
    ...inv,
    success: 'Ended',
  });
  return (
    <Section title="World events">
      <div className="flex gap-2">
        <select
          className="input"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          aria-label="Event kind"
        >
          {['yield_boost', 'rare_rush', 'demand_surge'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <button className="btn-primary" onClick={() => add.mutate(undefined)}>
          Start event
        </button>
      </div>
      <ul className="mt-3 space-y-1 text-sm">
        {q.data?.events.map((e) => (
          <li key={e.id} className="flex justify-between">
            <span>
              {e.title}{' '}
              <span className="text-xs text-mist-500">
                {new Date(e.startsAt).toLocaleString()} → {new Date(e.endsAt).toLocaleString()}
              </span>
            </span>
            <button className="text-xs text-ember-500" onClick={() => end.mutate(e.id)}>
              End now
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Announce() {
  const [body, setBody] = useState('');
  const send = useAction(() => api.post('/api/admin/announce', { body }), {
    invalidate: [],
    success: 'Announced',
  });
  return (
    <Section title="Announcement">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate(undefined, { onSuccess: () => setBody('') });
        }}
      >
        <textarea
          className="input"
          rows={3}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={500}
          aria-label="Announcement"
        />
        <button className="btn-primary mt-2" disabled={!body.trim()}>
          Send to everyone
        </button>
      </form>
    </Section>
  );
}

function Alerts() {
  const q = useAdminGet<{
    alerts: {
      id: string;
      kind: string;
      message: string;
      createdAt: string;
      acknowledged: boolean;
    }[];
  }>('/api/admin/alerts');
  const ack = useAction((id: string) => api.post(`/api/admin/alerts/${id}/ack`), { ...inv });
  if (q.isLoading) return <Loading />;
  return (
    <Section title="Alerts">
      {q.data?.alerts.length === 0 ? (
        <Empty title="No alerts" />
      ) : (
        <ul className="space-y-2 text-sm">
          {q.data?.alerts.map((a) => (
            <li key={a.id} className={a.acknowledged ? 'text-mist-500' : ''}>
              <span className="chip">{a.kind}</span> {a.message}{' '}
              <span className="text-xs">{new Date(a.createdAt).toLocaleString()}</span>{' '}
              {!a.acknowledged && (
                <button className="ml-2 text-xs text-sky-400" onClick={() => ack.mutate(a.id)}>
                  Acknowledge
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Reports() {
  const q = useAdminGet<{
    reports: {
      id: string;
      reason: string;
      targetName: string | null;
      messageBody: string | null;
      createdAt: string;
    }[];
  }>('/api/admin/reports');
  const resolve = useAction(
    (v: { id: string; hideMessage: boolean }) =>
      api.post(`/api/admin/reports/${v.id}/resolve`, {
        resolution: v.hideMessage ? 'Message hidden' : 'No action',
        hideMessage: v.hideMessage,
      }),
    { ...inv, success: 'Resolved' },
  );
  if (q.isLoading) return <Loading />;
  return (
    <Section title="Open reports">
      {q.data?.reports.length === 0 ? (
        <Empty title="No open reports" />
      ) : (
        <ul className="space-y-2 text-sm">
          {q.data?.reports.map((r) => (
            <li key={r.id} className="rounded-xl bg-ink-800 p-3">
              <p>
                <strong>{r.targetName ?? 'unknown'}</strong>:{' '}
                {r.messageBody ? `“${r.messageBody}”` : ''}
              </p>
              <p className="text-mist-400">Reason: {r.reason}</p>
              <div className="mt-2 flex gap-2">
                <button
                  className="btn-danger"
                  onClick={() => resolve.mutate({ id: r.id, hideMessage: true })}
                >
                  Hide message
                </button>
                <button
                  className="btn-ghost"
                  onClick={() => resolve.mutate({ id: r.id, hideMessage: false })}
                >
                  Dismiss
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Users() {
  const [qs, setQs] = useState('');
  const [flagged, setFlagged] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const q = useAdminGet<{
    users: {
      id: string;
      displayName: string;
      email: string | null;
      flagged: boolean;
      bannedAt: string | null;
      tradeFrozen: boolean;
    }[];
  }>(
    `/api/admin/users?${new URLSearchParams({ ...(qs ? { q: qs } : {}), ...(flagged ? { flagged: 'true' } : {}) })}`,
  );
  const act = useAction(
    (v: { id: string; path: string; body: unknown }) =>
      api.post(`/api/admin/users/${v.id}/${v.path}`, v.body),
    { ...inv, success: 'Done' },
  );
  const btn = (label: string, fn: () => void, danger = false): ReactNode => (
    <button className={danger ? 'btn-danger' : 'btn-ghost'} onClick={fn}>
      {label}
    </button>
  );
  return (
    <div className="space-y-4">
      <Section title="Users">
        <div className="flex gap-2">
          <input
            className="input"
            placeholder="Search name or email"
            value={qs}
            onChange={(e) => setQs(e.target.value)}
            aria-label="Search users"
          />
          <label className="flex items-center gap-1 text-sm">
            <input
              type="checkbox"
              checked={flagged}
              onChange={(e) => setFlagged(e.target.checked)}
            />{' '}
            flagged
          </label>
        </div>
        <ul className="mt-3 space-y-2 text-sm">
          {q.data?.users.map((u) => (
            <li key={u.id} className="rounded-xl bg-ink-800 p-2">
              <button
                className="text-left hover:underline"
                onClick={() => setSel(sel === u.id ? null : u.id)}
              >
                {u.displayName}
              </button>{' '}
              <span className="text-xs text-mist-500">{u.email}</span>
              {u.flagged && <span className="chip ml-1 text-ember-500">flagged</span>}
              {u.bannedAt && <span className="chip ml-1 text-ember-500">banned</span>}
              {u.tradeFrozen && <span className="chip ml-1">frozen</span>}
              <div className="mt-2 flex flex-wrap gap-1">
                {btn('Mute 24h', () =>
                  act.mutate({ id: u.id, path: 'mute', body: { minutes: 1440 } }),
                )}
                {btn('Unmute', () => act.mutate({ id: u.id, path: 'mute', body: { minutes: 0 } }))}
                {btn(u.tradeFrozen ? 'Unfreeze trading' : 'Freeze trading', () =>
                  act.mutate({ id: u.id, path: 'freeze', body: { frozen: !u.tradeFrozen } }),
                )}
                {btn(u.flagged ? 'Unflag' : 'Flag', () =>
                  act.mutate({ id: u.id, path: 'flag', body: { flagged: !u.flagged } }),
                )}
                {u.bannedAt
                  ? btn('Unban', () => act.mutate({ id: u.id, path: 'unban', body: {} }))
                  : btn(
                      'Ban',
                      () => {
                        const reason = prompt('Ban reason');
                        if (reason !== null)
                          act.mutate({ id: u.id, path: 'ban', body: { reason } });
                      },
                      true,
                    )}
              </div>
              {sel === u.id && <Fetch url={`/api/admin/users/${u.id}`} />}
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

function Ledger() {
  const [field, setField] = useState<'playerId' | 'holder' | 'instanceId'>('playerId');
  const [value, setValue] = useState('');
  const [url, setUrl] = useState<string | null>(null);
  return (
    <Section title="Ledger lookup">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setUrl(`/api/admin/ledger?${new URLSearchParams({ [field]: value })}`);
        }}
      >
        <select
          className="input w-auto"
          value={field}
          onChange={(e) => setField(e.target.value as typeof field)}
          aria-label="Lookup by"
        >
          {['playerId', 'holder', 'instanceId'].map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
        <input
          className="input flex-1"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label="Value"
        />
        <button className="btn-primary">Look up</button>
      </form>
      {url && (
        <div className="mt-3">
          <Fetch url={url} />
        </div>
      )}
    </Section>
  );
}
