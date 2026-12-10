import { RAW_RESOURCES } from '@relic/shared';
import { api, useAction, useMeta, usePlayer } from '../lib/hooks';
import { Loading, PageTitle } from '../components/ui';

export function World() {
  const meta = useMeta();
  const player = usePlayer();
  const move = useAction((region: string) => api.post('/api/player/region', { region }), {
    success: 'You travelled',
  });
  if (!meta.data) return <Loading />;
  const here = player.data?.player?.region;
  const mine = new Set(
    RAW_RESOURCES.filter((r) => r.role === player.data?.player?.role).map((r) => r.key),
  );
  return (
    <div>
      <PageTitle
        title="The world"
        sub="Each region favours some resources. Travel is free; choose where you gather."
      />
      <div className="grid gap-3 sm:grid-cols-2">
        {meta.data.regions.map((r) => (
          <div key={r.key} className={`card ${here === r.key ? 'border-gold-400' : ''}`}>
            <h2 className="text-lg font-semibold">
              {r.name} {here === r.key && <span className="chip text-gold-400">you are here</span>}
            </h2>
            <p className="mt-1 text-sm text-mist-400">{r.description}</p>
            <ul className="mt-2 flex flex-wrap gap-1 text-xs">
              {Object.entries(r.yieldBonus).map(([k, v]) => (
                <li
                  key={k}
                  className={`chip ${mine.has(k) ? 'border-gold-400/60' : ''} ${v > 1 ? 'text-moss-500' : 'text-ember-500'}`}
                >
                  {RAW_RESOURCES.find((x) => x.key === k)?.name ?? k} ×{v}
                </li>
              ))}
            </ul>
            {here !== r.key && player.data?.player && (
              <button className="btn-ghost mt-3" onClick={() => move.mutate(r.key)}>
                Travel here
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
