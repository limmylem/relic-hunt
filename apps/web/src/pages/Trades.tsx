import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, useAction, useNow, usePlayer } from '../lib/hooks';
import { duration } from '../lib/format';
import {
  ErrorBox,
  ItemLabel,
  Loading,
  PageTitle,
  PlayerLink,
  Section,
  Empty,
} from '../components/ui';
import { LinePicker, toApi, type Line } from '../components/LinePicker';

interface TradeItem {
  id: string;
  itemKey: string;
  qty: number;
  instanceId: string | null;
}
interface Trade {
  id: string;
  status: string;
  message: string;
  direction: 'incoming' | 'outgoing';
  fromName: string;
  toName: string;
  createdAt: string;
  expiresAt: string;
  offer: TradeItem[];
  request: TradeItem[];
}

export function Trades() {
  const player = usePlayer();
  const now = useNow(5000);
  const q = useQuery({
    queryKey: ['trades'],
    queryFn: () => api.get<{ trades: Trade[] }>('/api/trades'),
  });
  const [to, setTo] = useState('');
  const [offer, setOffer] = useState<Line[]>([]);
  const [request, setRequest] = useState<Line[]>([]);
  const [message, setMessage] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [giftTo, setGiftTo] = useState('');
  const [gift, setGift] = useState<Line[]>([]);
  const inv = { invalidate: [['trades'], ['player']] };
  const create = useAction(
    () =>
      api.post('/api/trades', {
        toPlayerName: to,
        offer: offer.map(toApi),
        request: request.map(toApi),
        message,
      }),
    {
      ...inv,
      success: 'Offer sent. Your side is held in escrow until it is accepted, declined or expires.',
    },
  );
  const act = useAction(
    (v: { id: string; action: 'accept' | 'decline' | 'cancel' }) =>
      api.post(`/api/trades/${v.id}/${v.action}`),
    { ...inv, success: 'Done' },
  );
  const sendGift = useAction(
    () => api.post('/api/gifts', { toPlayerName: giftTo, line: toApi(gift[0]!) }),
    { ...inv, success: 'Gift sent' },
  );
  if (q.isLoading || player.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const open = q.data!.trades.filter((t) => t.status === 'open');
  const closed = q.data!.trades.filter((t) => t.status !== 'open').slice(0, 20);

  return (
    <div className="space-y-4">
      <PageTitle
        title="Trades"
        sub="Direct offers between players. Both sides swap in one step, or not at all."
      />
      <Section title={`Open offers (${open.length})`}>
        {open.length === 0 ? (
          <Empty title="No open offers" />
        ) : (
          <ul className="space-y-3">
            {open.map((t) => (
              <li key={t.id} className="rounded-xl bg-ink-800 p-3 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <span>
                    {t.direction === 'incoming' ? (
                      <>
                        From <PlayerLink name={t.fromName} />
                      </>
                    ) : (
                      <>
                        To <PlayerLink name={t.toName} />
                      </>
                    )}
                  </span>
                  <span className="text-xs text-mist-500">
                    expires in {duration(new Date(t.expiresAt).getTime() - now)}
                  </span>
                </div>
                <TradeSides t={t} />
                {t.message && <p className="mt-2 italic text-mist-400">“{t.message}”</p>}
                <div className="mt-3 flex gap-2">
                  {t.direction === 'incoming' ? (
                    <>
                      <button
                        className="btn-primary"
                        onClick={() =>
                          confirm(
                            'Accept this trade? Items swap immediately and cannot be undone.',
                          ) && act.mutate({ id: t.id, action: 'accept' })
                        }
                      >
                        Accept
                      </button>
                      <button
                        className="btn-ghost"
                        onClick={() => act.mutate({ id: t.id, action: 'decline' })}
                      >
                        Decline
                      </button>
                    </>
                  ) : (
                    <button
                      className="btn-ghost"
                      onClick={() => act.mutate({ id: t.id, action: 'cancel' })}
                    >
                      Cancel and refund
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Make an offer">
        {!confirming ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              setConfirming(true);
            }}
          >
            <label className="block">
              <span className="label">Player name</span>
              <input
                className="input"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                required
                maxLength={40}
              />
            </label>
            <div className="grid gap-4 md:grid-cols-2">
              <LinePicker
                label="You give"
                lines={offer}
                onChange={setOffer}
                inventory={player.data?.inventory}
              />
              <LinePicker label="You ask for" lines={request} onChange={setRequest} />
            </div>
            <label className="block">
              <span className="label">Message (optional)</span>
              <input
                className="input"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                maxLength={280}
              />
            </label>
            <button className="btn-primary" disabled={!to || offer.length + request.length === 0}>
              Review offer
            </button>
          </form>
        ) : (
          <div className="space-y-3 text-sm">
            <p className="font-semibold">
              Check carefully before sending to <span className="text-gold-400">{to}</span>:
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <h3 className="label">You give (held in escrow now)</h3>
                {offer.length ? (
                  offer.map((l, i) => (
                    <div key={i}>
                      <ItemLabel itemKey={l.itemKey} qty={'qty' in l ? l.qty : undefined} />
                    </div>
                  ))
                ) : (
                  <p className="text-mist-500">Nothing</p>
                )}
              </div>
              <div>
                <h3 className="label">You receive</h3>
                {request.length ? (
                  request.map((l, i) => (
                    <div key={i}>
                      <ItemLabel itemKey={l.itemKey} qty={'qty' in l ? l.qty : undefined} />
                    </div>
                  ))
                ) : (
                  <p className="text-mist-500">Nothing (a gift)</p>
                )}
              </div>
            </div>
            <div className="flex gap-2">
              <button
                className="btn-primary"
                disabled={create.isPending}
                onClick={() =>
                  create.mutate(undefined, {
                    onSuccess: () => {
                      setConfirming(false);
                      setOffer([]);
                      setRequest([]);
                      setMessage('');
                    },
                  })
                }
              >
                Send offer
              </button>
              <button className="btn-ghost" onClick={() => setConfirming(false)}>
                Back
              </button>
            </div>
          </div>
        )}
      </Section>

      <Section title="Send a gift">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (confirm(`Give this to ${giftTo}? Gifts cannot be undone.`))
              sendGift.mutate(undefined, { onSuccess: () => setGift([]) });
          }}
        >
          <label className="block">
            <span className="label">Player name</span>
            <input
              className="input"
              value={giftTo}
              onChange={(e) => setGiftTo(e.target.value)}
              required
            />
          </label>
          <LinePicker
            label="Gift"
            lines={gift}
            onChange={setGift}
            inventory={player.data?.inventory}
            max={1}
          />
          <button className="btn-ghost" disabled={!giftTo || gift.length !== 1}>
            Send gift
          </button>
        </form>
      </Section>

      {closed.length > 0 && (
        <Section title="History">
          <ul className="space-y-2 text-sm">
            {closed.map((t) => (
              <li
                key={t.id}
                className="flex flex-wrap justify-between gap-2 border-t border-ink-700 pt-2"
              >
                <span>{t.direction === 'incoming' ? `From ${t.fromName}` : `To ${t.toName}`}</span>
                <span className="chip">{t.status}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

function TradeSides({ t }: { t: Trade }) {
  const give = t.direction === 'outgoing' ? t.offer : t.request;
  const get = t.direction === 'outgoing' ? t.request : t.offer;
  const list = (xs: TradeItem[]) =>
    xs.length ? (
      xs.map((x) => (
        <div key={x.id}>
          <ItemLabel itemKey={x.itemKey} qty={x.qty} />
        </div>
      ))
    ) : (
      <p className="text-mist-500">Nothing</p>
    );
  return (
    <div className="mt-2 grid grid-cols-2 gap-3">
      <div>
        <h3 className="label">You give</h3>
        {list(give)}
      </div>
      <div>
        <h3 className="label">You get</h3>
        {list(get)}
      </div>
    </div>
  );
}
