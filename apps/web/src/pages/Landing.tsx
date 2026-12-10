import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useMe, useMeta } from '../lib/hooks';
import type { PublicSeason, Tracker } from '../lib/types';
import { RelicPips } from '../components/ui';
import { ROLES } from '@relic/shared';

export function Landing() {
  const meta = useMeta();
  const me = useMe();
  const spec = useQuery({
    queryKey: ['spectate'],
    queryFn: () =>
      api.get<{ season: PublicSeason | null; tracker: Tracker; players: number }>(
        '/api/public/spectate',
      ),
  });
  const s = spec.data?.season;
  const leader = spec.data?.tracker.players[0];
  return (
    <div className="space-y-8">
      <section className="rounded-3xl border border-ink-700 bg-gradient-to-br from-ink-800 to-ink-950 p-6 md:p-10">
        <p className="text-sm font-semibold uppercase tracking-widest text-gold-400">
          {s ? `Season ${s.number} · ${s.status}` : 'Seasonal browser game'}
        </p>
        <h1 className="mt-2 text-4xl font-bold leading-tight md:text-5xl">
          {meta.data?.title ?? 'The Last Relic'}
        </h1>
        <p className="mt-3 max-w-xl text-lg text-parchment-300">{meta.data?.tagline}</p>
        {s && (
          <div className="mt-6 max-w-md rounded-2xl bg-ink-950/60 p-4">
            <p className="text-sm text-mist-400">This season the world races to forge</p>
            <p className="font-display text-2xl text-gold-400">{s.relic.name}</p>
            <div className="mt-3 flex items-center justify-between gap-3 text-sm">
              <span className="text-mist-400">
                {leader ? `${leader.name} leads` : 'No component forged yet'}
              </span>
              <RelicPips have={leader?.components ?? 0} />
            </div>
            <p className="mt-2 text-xs text-mist-500">
              {spec.data?.players ?? 0} players this season
            </p>
          </div>
        )}
        <div className="mt-6 flex flex-wrap gap-3">
          <Link to={me.data?.user ? '/play' : '/login'} className="btn-primary px-6 text-base">
            {me.data?.user ? 'Continue playing' : 'Play free'}
          </Link>
          <Link to="/watch" className="btn-ghost px-6 text-base">
            Watch the race
          </Link>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-3">
        {[
          [
            'Nobody can do it alone',
            'Each role makes only part of the chain. The seven components need Miners, Explorers, Smiths and Traders working together.',
          ],
          [
            'A new puzzle every season',
            'The recipe graph is generated fresh each season. No solved wiki: clues reveal it as the race goes on.',
          ],
          [
            'One winner, many legends',
            'The first Relic ends the season. The crafter and everyone whose work went into it enter the hall of fame.',
          ],
        ].map(([t, d]) => (
          <div key={t} className="card">
            <h2 className="text-lg font-semibold text-gold-400">{t}</h2>
            <p className="mt-2 text-sm text-parchment-300">{d}</p>
          </div>
        ))}
      </section>

      {meta.data && (
        <section>
          <h2 className="mb-3 text-xl font-semibold">Pick a role</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {ROLES.map((r) => (
              <div key={r} className="card">
                <h3 className="font-semibold">{meta.data.roles[r].name}</h3>
                <p className="mt-1 text-sm text-mist-400">{meta.data.roles[r].blurb}</p>
                <p className="mt-2 text-xs text-gold-400">{meta.data.roles[r].perk}</p>
              </div>
            ))}
          </div>
        </section>
      )}
      <p className="text-xs text-mist-500">
        Free to play. No real-money items, no loot boxes, no pay-to-win. Money can only ever buy
        cosmetics.
      </p>
    </div>
  );
}
