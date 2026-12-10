import { useNow } from '../lib/hooks';
import { ago, duration } from '../lib/format';
import type { Clue, Milestone, Ritual, Tracker, WorldEvent } from '../lib/types';
import { Empty, RelicPips, Section } from './ui';

export function RitualBanner({ ritual }: { ritual: Ritual }) {
  const now = useNow();
  const left = new Date(ritual.completesAt).getTime() - now;
  return (
    <div
      className="rounded-2xl border border-ember-500 bg-ember-500/15 p-4 text-center"
      role="alert"
    >
      <p className="text-sm uppercase tracking-widest text-ember-500">The ritual has begun</p>
      <p className="mt-1 text-lg">
        <strong>{ritual.playerName}</strong> stands at the Altar.
      </p>
      <p className="mt-2 font-mono text-4xl tabular-nums text-parchment-100">{duration(left)}</p>
    </div>
  );
}

export function TrackerPanel({ tracker }: { tracker: Tracker }) {
  const rows = [...tracker.guilds, ...tracker.players]
    .sort((a, b) => b.components - a.components)
    .slice(0, 15);
  return (
    <Section
      title="The race"
      right={
        <span className="text-xs text-mist-400">{tracker.componentsCrafted} components forged</span>
      }
    >
      {rows.length === 0 ? (
        <Empty title="No one holds a component yet" />
      ) : (
        <ol className="space-y-2 text-sm">
          {rows.map((c, i) => (
            <li key={`${c.kind}:${c.id}`} className="flex items-center justify-between gap-2">
              <span className="truncate">
                <span className="mr-2 text-mist-500">{i + 1}.</span>
                {c.kind === 'guild' ? <span className="text-gold-400">[{c.guildTag}] </span> : null}
                {c.name}
                {c.kind === 'player' && c.role && (
                  <span className="ml-1 text-xs text-mist-500">{c.role}</span>
                )}
              </span>
              <RelicPips have={c.components} />
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

export function CluesPanel({ clues, extra }: { clues: Clue[]; extra?: React.ReactNode }) {
  return (
    <Section title="Clues" right={extra}>
      {clues.length === 0 ? (
        <Empty title="No clues published yet" />
      ) : (
        <ul className="space-y-3">
          {clues.map((c) => (
            <li
              key={c.id}
              className={`rounded-xl p-3 ${c.private ? 'border border-sky-400/40 bg-sky-400/10' : 'bg-ink-800'}`}
            >
              <p className="font-semibold">
                {c.title} {c.private && <span className="chip text-sky-400">private hint</span>}
              </p>
              <p className="mt-1 text-sm text-parchment-300">{c.body}</p>
              <p className="mt-1 text-xs text-mist-500">{ago(c.publishedAt)}</p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function EventsPanel({ events }: { events: WorldEvent[] }) {
  const now = useNow(10_000);
  if (events.length === 0) return null;
  return (
    <Section title="World events">
      <ul className="space-y-2 text-sm">
        {events.map((e) => (
          <li key={e.id}>
            <p className="font-semibold">
              {e.title}{' '}
              {e.active ? (
                <span className="chip text-moss-500">active</span>
              ) : e.earlyIntel ? (
                <span className="chip text-sky-400">explorer intel</span>
              ) : null}
            </p>
            <p className="text-parchment-300">{e.description}</p>
            <p className="text-xs text-mist-500">
              {e.active
                ? `ends in ${duration(new Date(e.endsAt).getTime() - now)}`
                : new Date(e.startsAt).getTime() <= now
                  ? 'starting now'
                  : `starts in ${duration(new Date(e.startsAt).getTime() - now)}`}
            </p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function MilestonesPanel({ milestones }: { milestones: Milestone[] }) {
  const share = (m: Milestone) => {
    const url = `${location.origin}/watch?m=${m.id}`;
    if (navigator.share) void navigator.share({ title: m.title, url }).catch(() => {});
    else void navigator.clipboard?.writeText(url);
  };
  return (
    <Section title="Milestones">
      {milestones.length === 0 ? (
        <Empty title="Nothing yet. History is waiting." />
      ) : (
        <ul className="space-y-2 text-sm">
          {milestones.map((m) => (
            <li key={m.id} className="flex justify-between gap-2">
              <span>
                {m.title} <span className="text-xs text-mist-500">{ago(m.createdAt)}</span>
              </span>
              <button className="text-xs text-sky-400 hover:underline" onClick={() => share(m)}>
                Share
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
