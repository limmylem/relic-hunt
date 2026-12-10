import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, useAction, useItems, useMeta, usePlayer } from '../lib/hooks';
import { ErrorBox, ItemLabel, Loading, Meter, PageTitle, Section, Empty } from '../components/ui';
import type { Instance } from '../lib/types';

export function Inventory() {
  const player = usePlayer();
  const meta = useMeta();
  const items = useItems();
  const repair = useAction(
    (v: { itemKey?: string; instanceId?: string }) =>
      api.post<{ cost: number }>('/api/inventory/repair', v),
    { success: 'Repaired' },
  );
  const storage = useAction(() => api.post('/api/player/storage'), { success: 'Storage upgraded' });
  const [open, setOpen] = useState<string | null>(null);
  if (player.isLoading) return <Loading />;
  if (player.error) return <ErrorBox error={player.error} />;
  const st = player.data!;
  const p = st.player;
  if (!p)
    return (
      <Empty title="You have not joined this season">
        <Link className="underline" to="/play">
          Join now
        </Link>
      </Empty>
    );
  const minUsable = Number(meta.data?.config.minUsableCondition ?? 40);

  return (
    <div className="space-y-4">
      <PageTitle
        title="Inventory"
        sub={`${st.inventory.gold} Gold · ${p.used}/${p.capacity} slots (Gold takes no space)`}
      />
      <Section
        title="Storage"
        right={
          <button
            className="btn-ghost"
            disabled={storage.isPending}
            onClick={() => storage.mutate(undefined)}
          >
            Upgrade for {p.storageUpgradeCost} Gold
          </button>
        }
      >
        <Meter
          value={p.used}
          max={p.capacity}
          label="Storage used"
          color={p.used >= p.capacity ? 'bg-ember-500' : 'bg-gold-400'}
        />
        <p className="mt-2 text-xs text-mist-500">
          Level {p.storageLevel}. Results always arrive, but while you are over capacity you cannot
          start actions or receive trades.
        </p>
      </Section>

      <Section title="Stacks">
        {st.inventory.stacks.length === 0 ? (
          <Empty title="Empty">Gather something on the Play page.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-mist-500">
              <tr>
                <th className="py-1">Item</th>
                <th>Condition</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {st.inventory.stacks.map((s) => (
                <tr key={s.itemKey} className="border-t border-ink-700">
                  <td className="py-2">
                    <ItemLabel itemKey={s.itemKey} qty={s.qty} />
                  </td>
                  <td>
                    {items.get(s.itemKey)?.decays ? (
                      <span className={s.condition < minUsable ? 'text-ember-500' : ''}>
                        {Math.round(s.condition)}%
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="space-x-2 text-right">
                    {items.get(s.itemKey)?.decays && s.condition < 100 && (
                      <button
                        className="text-xs text-gold-400 hover:underline"
                        onClick={() => repair.mutate({ itemKey: s.itemKey })}
                      >
                        Repair
                      </button>
                    )}
                    <Link
                      className="text-xs text-sky-400 hover:underline"
                      to={`/market/${s.itemKey}`}
                    >
                      Market
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Unique items">
        {st.inventory.instances.length === 0 ? (
          <Empty title="No components yet">
            Components are unique, signed by their crafter, and carry their full history.
          </Empty>
        ) : (
          <ul className="space-y-2">
            {st.inventory.instances.map((i) => (
              <InstanceRow
                key={i.id}
                i={i}
                open={open === i.id}
                toggle={() => setOpen(open === i.id ? null : i.id)}
                onRepair={() => repair.mutate({ instanceId: i.id })}
                minUsable={minUsable}
              />
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function InstanceRow({
  i,
  open,
  toggle,
  onRepair,
  minUsable,
}: {
  i: Instance;
  open: boolean;
  toggle: () => void;
  onRepair: () => void;
  minUsable: number;
}) {
  return (
    <li className="rounded-xl bg-ink-800 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ItemLabel itemKey={i.itemKey} condition={i.condition} />
        <div className="flex gap-3 text-xs">
          {i.condition < 100 && (
            <button className="text-gold-400 hover:underline" onClick={onRepair}>
              Repair
            </button>
          )}
          <button className="text-mist-400 hover:underline" aria-expanded={open} onClick={toggle}>
            History
          </button>
        </div>
      </div>
      {i.condition < minUsable && (
        <p className="mt-1 text-xs text-ember-500">
          Too worn to use in a craft or ritual. Repair it first.
        </p>
      )}
      {open && (
        <ol className="mt-2 space-y-1 border-l border-ink-600 pl-3 text-xs text-mist-400">
          {i.provenance.map((pv, n) => (
            <li key={n}>
              {new Date(pv.at).toLocaleString()}: {pv.reason.replace(/_/g, ' ')} →{' '}
              <code>{pv.holder}</code>
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}
