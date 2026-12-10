import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, useItems } from '../lib/hooks';
import { duration } from '../lib/format';
import type { PublicSeason } from '../lib/types';
import { Empty, ErrorBox, Loading, PageTitle, PlayerLink, Section } from '../components/ui';

interface HofSeason {
  number: number;
  name: string;
  relicName: string;
  winnerName: string | null;
  winnerGuildName: string | null;
  endedAt: string;
  durationMs: number;
  entries: { name: string; kind: string; role: string | null; guildName: string | null }[];
}

export function HallOfFame() {
  const q = useQuery({
    queryKey: ['hof'],
    queryFn: () => api.get<{ seasons: HofSeason[] }>('/api/public/hall-of-fame'),
  });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  return (
    <div className="space-y-4">
      <PageTitle title="Hall of Fame" sub="Every Relic ever forged, and everyone who helped." />
      {q.data!.seasons.length === 0 && (
        <Empty title="No season has finished yet">Be the first name on this wall.</Empty>
      )}
      {q.data!.seasons.map((s) => (
        <Section
          key={s.number}
          title={`Season ${s.number}: ${s.relicName}`}
          right={
            <Link className="text-xs text-sky-400 hover:underline" to={`/recap/${s.number}`}>
              Recap
            </Link>
          }
        >
          <p className="text-lg">
            {s.winnerName ? (
              <>
                <span className="text-gold-400">★</span> <PlayerLink name={s.winnerName} />
                {s.winnerGuildName && (
                  <span className="text-mist-400"> of {s.winnerGuildName}</span>
                )}
              </>
            ) : (
              <span className="text-mist-400">Unclaimed</span>
            )}
          </p>
          <p className="text-xs text-mist-500">
            Ended {new Date(s.endedAt).toLocaleDateString()} after {duration(s.durationMs)}
          </p>
          {s.entries.filter((e) => e.kind !== 'winner').length > 0 && (
            <p className="mt-2 text-sm text-parchment-300">
              Contributors:{' '}
              {s.entries
                .filter((e) => e.kind !== 'winner')
                .map((e, i) => (
                  <span key={i}>
                    {i > 0 && ', '}
                    <PlayerLink name={e.name} />
                  </span>
                ))}
            </p>
          )}
        </Section>
      ))}
    </div>
  );
}

interface RecapData {
  season: PublicSeason;
  result: {
    winnerName: string | null;
    winnerGuildName: string | null;
    relicName: string;
    durationMs: number;
    contributors: { name: string; role: string; items: string[] }[];
    stats: Record<string, unknown>;
  } | null;
  timeline: { kind: string; title: string; createdAt: string }[];
  bigTrades: {
    id: string;
    from_name: string;
    to_name: string;
    lines: number;
    components: number;
  }[];
  graph: {
    items: { key: string; name: string; tier: number }[];
    recipes: { output: string; inputs: { item: string; qty: number }[] }[];
  } | null;
}

export function Recap() {
  const { number = '' } = useParams();
  const items = useItems();
  const q = useQuery({
    queryKey: ['recap', number],
    queryFn: () => api.get<RecapData>(`/api/public/seasons/${number}/recap`),
  });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data!;
  const name = (k: string) => d.graph?.items.find((i) => i.key === k)?.name ?? items.name(k);
  return (
    <div className="space-y-4">
      <PageTitle title={`Season ${d.season.number} recap`} sub={d.season.relic.name} />
      {d.result && (
        <Section title="The winner">
          <p className="text-xl">
            {d.result.winnerName ? <PlayerLink name={d.result.winnerName} /> : 'No winner'}
            {d.result.winnerGuildName && (
              <span className="text-mist-400"> of {d.result.winnerGuildName}</span>
            )}
          </p>
          <p className="text-sm text-mist-400">after {duration(d.result.durationMs)}</p>
          {d.result.contributors.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm">
              {d.result.contributors.map((c) => (
                <li key={c.name}>
                  <PlayerLink name={c.name} /> <span className="text-mist-500">({c.role})</span>:{' '}
                  {c.items.map(name).join(', ')}
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
      <Section title="Timeline">
        <ol className="space-y-1 border-l border-ink-600 pl-3 text-sm">
          {d.timeline.map((t, i) => (
            <li key={i}>
              <span className="text-xs text-mist-500">
                {new Date(t.createdAt).toLocaleString()}
              </span>{' '}
              {t.title}
            </li>
          ))}
        </ol>
      </Section>
      {d.bigTrades.length > 0 && (
        <Section title="Biggest trades">
          <ul className="space-y-1 text-sm">
            {d.bigTrades.map((t) => (
              <li key={t.id}>
                {t.from_name} ⇄ {t.to_name}: {t.lines} lines, {t.components} component(s)
              </li>
            ))}
          </ul>
        </Section>
      )}
      {d.graph && (
        <Section title="The full recipe tree">
          <ul className="grid gap-1 text-sm sm:grid-cols-2">
            {d.graph.recipes.map((r) => (
              <li key={r.output}>
                <strong>{name(r.output)}</strong> ←{' '}
                {r.inputs.map((i) => `${i.qty}× ${name(i.item)}`).join(', ')}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
