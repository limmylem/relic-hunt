import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, useNow } from '../lib/hooks';
import { duration } from '../lib/format';
import type { Clue, Milestone, PublicSeason, Ritual, Tracker, WorldEvent } from '../lib/types';
import { Empty, ErrorBox, Loading, PageTitle } from '../components/ui';
import {
  CluesPanel,
  EventsPanel,
  MilestonesPanel,
  RitualBanner,
  TrackerPanel,
} from '../components/WorldPanels';

interface Spectate {
  season: PublicSeason | null;
  ritual: Ritual | null;
  tracker: Tracker;
  clues: Clue[];
  events: WorldEvent[];
  milestones: Milestone[];
  result: { winnerName: string | null; winnerGuildName: string | null; relicName: string } | null;
  players: number;
}

/** Public spectator page: no login needed. */
export function Watch() {
  const q = useQuery({
    queryKey: ['spectate'],
    queryFn: () => api.get<Spectate>('/api/public/spectate'),
    refetchInterval: 15_000,
  });
  const now = useNow();
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data!;
  if (!d.season)
    return (
      <Empty title="No season right now">
        See past winners in the{' '}
        <Link className="underline" to="/hall-of-fame">
          Hall of Fame
        </Link>
        .
      </Empty>
    );
  const s = d.season;
  const shareSeason = () => void navigator.clipboard?.writeText(`${location.origin}/watch`);
  return (
    <div className="space-y-4">
      <PageTitle
        title={s.relic.name}
        sub={
          <>
            Season {s.number}: {s.name} · {d.players} players · {s.status}
            {s.status === 'registration' && (
              <> · starts in {duration(new Date(s.startsAt).getTime() - now)}</>
            )}
          </>
        }
        right={
          <div className="flex gap-2">
            <button className="btn-ghost" onClick={shareSeason}>
              Copy link
            </button>
            <Link to="/play" className="btn-primary">
              Play
            </Link>
          </div>
        }
      />
      {d.ritual && <RitualBanner ritual={d.ritual} />}
      {d.result && (
        <div className="rounded-2xl border border-gold-400 bg-gold-400/10 p-6 text-center">
          <p className="text-sm uppercase tracking-widest text-gold-400">The season is over</p>
          <p className="mt-2 text-2xl font-bold">
            {d.result.winnerName ? (
              <>
                {d.result.winnerName}
                {d.result.winnerGuildName && ` of ${d.result.winnerGuildName}`} forged{' '}
                {d.result.relicName}
              </>
            ) : (
              'No one forged the Relic'
            )}
          </p>
          <Link className="mt-2 inline-block underline" to={`/recap/${s.number}`}>
            Read the recap
          </Link>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="space-y-4">
          <TrackerPanel tracker={d.tracker} />
          <MilestonesPanel milestones={d.milestones} />
        </div>
        <div className="space-y-4">
          <EventsPanel events={d.events} />
          <CluesPanel clues={d.clues} />
        </div>
      </div>
    </div>
  );
}
