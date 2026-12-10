import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, useAction, useItems, useMeta, usePlayer } from '../lib/hooks';
import { ErrorBox, ItemLabel, Loading, PageTitle, Section, Empty } from '../components/ui';
import { PriceChart } from '../components/PriceChart';

interface SummaryRow {
  item_key: string;
  last_price: number | null;
  volume: number;
  best_ask: number | null;
  best_bid: number | null;
}
interface Order {
  id: string;
  itemKey: string;
  side: 'buy' | 'sell';
  price: number;
  qty: number;
  remaining: number;
  createdAt: string;
}

export function Market() {
  const items = useItems();
  const q = useQuery({
    queryKey: ['market'],
    queryFn: () => api.get<{ summary: SummaryRow[]; myOrders: Order[] }>('/api/market'),
    refetchInterval: 15_000,
  });
  const cancel = useAction((id: string) => api.del(`/api/market/orders/${id}`), {
    invalidate: [['market'], ['player']],
    success: 'Order cancelled, escrow returned',
  });
  const [tier, setTier] = useState(1);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const rows = q.data!.summary.filter(
    (r) => items.get(r.item_key)?.tier === tier && items.get(r.item_key)?.stackable,
  );
  return (
    <div className="space-y-4">
      <PageTitle
        title="Market"
        sub="A shared order book per item. Fees are burned. Unique components trade through direct offers."
      />
      <div className="flex gap-1">
        {[1, 2].map((t) => (
          <button
            key={t}
            className={tier === t ? 'btn-primary' : 'btn-ghost'}
            onClick={() => setTier(t)}
          >
            {t === 1 ? 'Raw' : 'Intermediate'}
          </button>
        ))}
        <Link to="/trades" className="btn-ghost ml-auto">
          Direct trades →
        </Link>
      </div>
      <Section title="Items">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="text-left text-xs text-mist-500">
              <tr>
                <th className="py-1">Item</th>
                <th className="text-right">Last</th>
                <th className="text-right">Bid</th>
                <th className="text-right">Ask</th>
                <th className="text-right">Volume</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.item_key} className="border-t border-ink-700 hover:bg-ink-800">
                  <td className="py-2">
                    <Link to={`/market/${r.item_key}`}>
                      <ItemLabel itemKey={r.item_key} />
                    </Link>
                  </td>
                  <td className="text-right tabular-nums">{r.last_price ?? '—'}</td>
                  <td className="text-right tabular-nums text-moss-500">{r.best_bid ?? '—'}</td>
                  <td className="text-right tabular-nums text-ember-500">{r.best_ask ?? '—'}</td>
                  <td className="text-right tabular-nums text-mist-400">{r.volume}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      <Section title="My open orders">
        {q.data!.myOrders.length === 0 ? (
          <Empty title="No open orders" />
        ) : (
          <ul className="space-y-1 text-sm">
            {q.data!.myOrders.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-2">
                <span>
                  <span className={o.side === 'buy' ? 'text-moss-500' : 'text-ember-500'}>
                    {o.side}
                  </span>{' '}
                  <ItemLabel itemKey={o.itemKey} qty={o.remaining} /> @ {o.price}
                </span>
                <button
                  className="text-xs text-ember-500 hover:underline"
                  onClick={() => cancel.mutate(o.id)}
                >
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

interface ItemView {
  book: {
    bids: { price: number; qty: number; orders: number }[];
    asks: { price: number; qty: number; orders: number }[];
  };
  history: { price: number; qty: number; npc: boolean; at: string }[];
  npc: {
    buyPrice: number;
    sellPrice: number;
    buyVolumeLeft: number;
    sellVolumeLeft: number;
  } | null;
}

export function MarketItem() {
  const { item = '' } = useParams();
  const items = useItems();
  const meta = useMeta();
  const player = usePlayer();
  const q = useQuery({
    queryKey: ['market', item],
    queryFn: () => api.get<ItemView>(`/api/market/${encodeURIComponent(item)}`),
    refetchInterval: 10_000,
  });
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [price, setPrice] = useState('');
  const [qty, setQty] = useState('1');
  const [npcQty, setNpcQty] = useState('1');
  const place = useAction(
    (v: { itemKey: string; side: 'buy' | 'sell'; price: number; qty: number }) =>
      api.post<{ filled: number }>('/api/market/orders', v),
    {
      invalidate: [['market'], ['player']],
      success: (r) => (r.filled ? `Filled ${r.filled} immediately` : 'Order placed'),
    },
  );
  const npc = useAction(
    (v: { itemKey: string; side: 'buy' | 'sell'; qty: number; expectedPrice: number }) =>
      api.post('/api/market/npc', v),
    { invalidate: [['market'], ['player']], success: 'Done' },
  );
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const v = q.data!;
  const isTrader = player.data?.player?.role === 'trader';
  const feeRate = Number(isTrader ? meta.data?.config.traderFee : meta.data?.config.marketFee) || 0;
  const held = player.data?.inventory.stacks.find((s) => s.itemKey === item)?.qty ?? 0;
  const p = Number(price);
  const n = Number(qty);
  const total = p * n;
  const fee = Math.floor(total * feeRate);

  return (
    <div className="space-y-4">
      <PageTitle
        title={items.name(item)}
        sub={
          <>
            You hold {held}.{' '}
            <Link className="underline" to="/market">
              All items
            </Link>
          </>
        }
      />
      <Section title="Price history">
        <PriceChart points={v.history} />
      </Section>
      <div className="grid gap-4 md:grid-cols-2">
        <Section title="Order book">
          <div className="grid grid-cols-2 gap-4 text-sm">
            <BookSide
              title="Bids"
              rows={v.book.bids}
              cls="text-moss-500"
              onPick={(pr) => {
                setSide('sell');
                setPrice(String(pr));
              }}
            />
            <BookSide
              title="Asks"
              rows={v.book.asks}
              cls="text-ember-500"
              onPick={(pr) => {
                setSide('buy');
                setPrice(String(pr));
              }}
            />
          </div>
        </Section>
        <Section title="Place an order">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              place.mutate({ itemKey: item, side, price: p, qty: n });
            }}
          >
            <div className="flex gap-1">
              {(['buy', 'sell'] as const).map((s) => (
                <button
                  type="button"
                  key={s}
                  className={side === s ? 'btn-primary flex-1' : 'btn-ghost flex-1'}
                  onClick={() => setSide(s)}
                >
                  {s === 'buy' ? 'Buy' : 'Sell'}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="label">Price (Gold each)</span>
                <input
                  className="input"
                  inputMode="numeric"
                  value={price}
                  onChange={(e) => setPrice(e.target.value.replace(/\D/g, ''))}
                  required
                />
              </label>
              <label>
                <span className="label">Quantity</span>
                <input
                  className="input"
                  inputMode="numeric"
                  value={qty}
                  onChange={(e) => setQty(e.target.value.replace(/\D/g, ''))}
                  required
                />
              </label>
            </div>
            {p > 0 && n > 0 && (
              <p className="text-xs text-mist-400">
                {side === 'buy'
                  ? `Locks up to ${total} Gold in escrow.`
                  : `Locks ${n} in escrow. You receive about ${total - fee} Gold after a ${fee} Gold fee (burned).`}{' '}
                Fills happen at the resting order's price.
              </p>
            )}
            <button className="btn-primary w-full" disabled={!(p > 0 && n > 0) || place.isPending}>
              Place {side} order
            </button>
          </form>
        </Section>
      </div>
      {v.npc && (
        <Section title="Merchant (NPC)">
          <p className="text-sm text-mist-400">
            The merchant always trades, at poor prices, and only so much per day. It is a safety
            net, not a market.
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label>
              <span className="label">Quantity</span>
              <input
                className="input w-24"
                inputMode="numeric"
                value={npcQty}
                onChange={(e) => setNpcQty(e.target.value.replace(/\D/g, ''))}
              />
            </label>
            <button
              className="btn-ghost"
              disabled={v.npc.sellVolumeLeft < Number(npcQty) || npc.isPending}
              onClick={() =>
                npc.mutate({
                  itemKey: item,
                  side: 'buy',
                  qty: Number(npcQty),
                  expectedPrice: v.npc!.sellPrice,
                })
              }
            >
              Buy at {v.npc.sellPrice}
            </button>
            <button
              className="btn-ghost"
              disabled={
                v.npc.buyVolumeLeft < Number(npcQty) || held < Number(npcQty) || npc.isPending
              }
              onClick={() =>
                npc.mutate({
                  itemKey: item,
                  side: 'sell',
                  qty: Number(npcQty),
                  expectedPrice: v.npc!.buyPrice,
                })
              }
            >
              Sell at {v.npc.buyPrice}
            </button>
            <span className="text-xs text-mist-500">
              Left today: buys {v.npc.sellVolumeLeft}, sells {v.npc.buyVolumeLeft}
            </span>
          </div>
        </Section>
      )}
    </div>
  );
}

function BookSide({
  title,
  rows,
  cls,
  onPick,
}: {
  title: string;
  rows: { price: number; qty: number }[];
  cls: string;
  onPick: (p: number) => void;
}) {
  return (
    <div>
      <h3 className="label">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-mist-500">—</p>
      ) : (
        <ul>
          {rows.slice(0, 10).map((r) => (
            <li key={r.price}>
              <button
                className="flex w-full justify-between hover:bg-ink-800"
                onClick={() => onPick(r.price)}
              >
                <span className={`tabular-nums ${cls}`}>{r.price}</span>
                <span className="tabular-nums text-mist-400">{r.qty}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
