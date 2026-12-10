import { useQuery } from '@tanstack/react-query';
import { api, useAction, usePlayer } from '../lib/hooks';
import type { Clue, Milestone, Ritual, WorldEvent } from '../lib/types';
import { ErrorBox, Loading, PageTitle } from '../components/ui';
import { CluesPanel, EventsPanel, MilestonesPanel, RitualBanner } from '../components/WorldPanels';

export function Feed() {
  const q = useQuery({
    queryKey: ['feed'],
    queryFn: () =>
      api.get<{
        clues: Clue[];
        events: WorldEvent[];
        milestones: Milestone[];
        ritual: Ritual | null;
      }>('/api/feed'),
  });
  const player = usePlayer();
  const hint = useAction(() => api.post<{ title: string }>('/api/clues/hint'), {
    invalidate: [['feed'], ['catalogue'], ['player']],
    success: (r) => `You found: ${r.title}`,
  });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data!;
  const explorer = player.data?.player?.role === 'explorer';
  return (
    <div className="space-y-4">
      <PageTitle
        title="Clues & news"
        sub="Clues reveal hidden recipes over the season. Explorers can seek private hints and see events early."
      />
      {d.ritual && <RitualBanner ritual={d.ritual} />}
      <div className="grid gap-4 lg:grid-cols-2">
        <CluesPanel
          clues={d.clues}
          extra={
            explorer && (
              <button
                className="btn-ghost text-sky-400"
                disabled={hint.isPending}
                onClick={() => hint.mutate(undefined)}
              >
                Seek a hint
              </button>
            )
          }
        />
        <div className="space-y-4">
          <EventsPanel events={d.events} />
          <MilestonesPanel milestones={d.milestones} />
        </div>
      </div>
    </div>
  );
}
