import { useMemo, useState } from 'react';
import { api, useAction, useCatalogue, useItems, usePlayer } from '../lib/hooks';
import { tierLabel } from '../lib/format';
import { ErrorBox, ItemLabel, Loading, PageTitle, Section, Empty } from '../components/ui';
import type { Catalogue } from '../lib/types';

/**
 * Shows the recipes this player knows. The server decides what is revealed;
 * the "have" counts are only a hint, the server re-checks everything.
 */
export function Craft() {
  const cat = useCatalogue();
  const player = usePlayer();
  const items = useItems();
  const [filter, setFilter] = useState<'mine' | 'all'>('mine');
  const craft = useAction((output: string) => api.post('/api/actions/craft', { output }), {
    success: 'Crafting started',
  });
  const held = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of player.data?.inventory.stacks ?? []) m.set(s.itemKey, s.qty);
    for (const i of player.data?.inventory.instances ?? [])
      m.set(i.itemKey, (m.get(i.itemKey) ?? 0) + 1);
    return m;
  }, [player.data]);
  if (cat.isLoading || player.isLoading) return <Loading />;
  if (cat.error) return <ErrorBox error={cat.error} />;
  const role = player.data?.player?.role;
  const recipes = (cat.data as Catalogue).recipes.filter(
    (r) => r.tier < 4 && (filter === 'all' || r.role === role),
  );
  const known = recipes.filter((r) => r.revealed);
  const hidden = recipes.length - known.length;

  return (
    <div className="space-y-4">
      <PageTitle
        title="Workshop"
        sub="You can only craft your own role's recipes. Recipes for other roles show you what to trade for."
        right={
          <div className="flex gap-1" role="tablist">
            {(['mine', 'all'] as const).map((f) => (
              <button
                key={f}
                role="tab"
                aria-selected={filter === f}
                className={filter === f ? 'btn-primary' : 'btn-ghost'}
                onClick={() => setFilter(f)}
              >
                {f === 'mine' ? 'My role' : 'All known'}
              </button>
            ))}
          </div>
        }
      />
      {known.length === 0 && (
        <Empty title="No recipes known yet">
          Clues, Explorer hints and trading partners reveal more over the season.
        </Empty>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {known.map((r) => {
          const can = r.role === role && r.inputs.every((i) => (held.get(i.item) ?? 0) >= i.qty);
          return (
            <Section
              key={r.output}
              title={items.name(r.output)}
              right={<span className="chip">{tierLabel[r.tier]}</span>}
            >
              <ul className="space-y-1 text-sm">
                {r.inputs.map((i) => (
                  <li key={i.item} className="flex justify-between">
                    <ItemLabel itemKey={i.item} qty={i.qty} />
                    <span
                      className={
                        (held.get(i.item) ?? 0) >= i.qty ? 'text-moss-500' : 'text-mist-500'
                      }
                    >
                      have {held.get(i.item) ?? 0}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-mist-500">
                {r.energyCost} energy · {r.durationMinutes} min (game time) · inputs are used when
                you queue it
              </p>
              {r.role === role ? (
                <button
                  className="btn-primary mt-3 w-full"
                  disabled={!can || craft.isPending}
                  onClick={() => craft.mutate(r.output)}
                >
                  Craft
                </button>
              ) : (
                <p className="mt-3 text-xs text-sky-400">Made by another role: trade for it.</p>
              )}
            </Section>
          );
        })}
      </div>
      {hidden > 0 && (
        <p className="text-sm text-mist-400">
          {hidden} more recipe(s) are still hidden. Watch the clue feed.
        </p>
      )}
    </div>
  );
}
