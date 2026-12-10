import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, useAction, useMe } from '../lib/hooks';
import { ErrorBox, Loading, PageTitle, PlayerLink } from '../components/ui';

interface Msg {
  id: string;
  userId: string;
  displayName: string;
  body: string;
  createdAt: string;
}

export function Chat() {
  const [params, setParams] = useSearchParams();
  const channel = params.get('channel') === 'guild' ? 'guild' : 'global';
  const me = useMe();
  const q = useQuery({
    queryKey: ['chat', channel],
    queryFn: () => api.get<{ messages: Msg[] }>(`/api/chat?channel=${channel}`),
    refetchInterval: 30_000,
  });
  const [body, setBody] = useState('');
  const post = useAction(() => api.post('/api/chat', { channel, body }), {
    invalidate: [['chat']],
  });
  const report = useAction(
    (v: { messageId: string; reason: string }) => api.post('/api/reports', v),
    { invalidate: [], success: 'Reported. A moderator will review it.' },
  );
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [q.data]);
  const muted = me.data?.user?.mutedUntil && new Date(me.data.user.mutedUntil) > new Date();

  return (
    <div className="flex h-[calc(100dvh-10rem)] flex-col">
      <PageTitle
        title="Chat"
        right={
          <div className="flex gap-1">
            {(['global', 'guild'] as const).map((c) => (
              <button
                key={c}
                className={channel === c ? 'btn-primary' : 'btn-ghost'}
                onClick={() => setParams({ channel: c })}
              >
                {c === 'global' ? 'World' : 'Guild'}
              </button>
            ))}
          </div>
        }
      />
      <div className="card flex-1 overflow-y-auto" aria-live="polite">
        {q.isLoading ? (
          <Loading />
        ) : q.error ? (
          <ErrorBox error={q.error} />
        ) : (
          <ul className="space-y-2 text-sm">
            {q.data!.messages.map((m) => (
              <li key={m.id} className="group">
                <PlayerLink name={m.displayName} />{' '}
                <span className="text-xs text-mist-500">
                  {new Date(m.createdAt).toLocaleTimeString()}
                </span>
                {m.userId !== me.data?.user?.id && (
                  <button
                    className="ml-2 hidden text-xs text-mist-500 hover:text-ember-500 group-hover:inline focus:inline"
                    onClick={() => {
                      const reason = prompt('Why are you reporting this message?');
                      if (reason && reason.length >= 3) report.mutate({ messageId: m.id, reason });
                    }}
                  >
                    Report
                  </button>
                )}
                <p className="break-words text-parchment-100">{m.body}</p>
              </li>
            ))}
          </ul>
        )}
        <div ref={end} />
      </div>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (body.trim()) post.mutate(undefined, { onSuccess: () => setBody('') });
        }}
      >
        <input
          className="input flex-1"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={280}
          placeholder={muted ? 'You are muted' : 'Say something kind…'}
          disabled={!!muted}
          aria-label="Message"
        />
        <button className="btn-primary" disabled={!body.trim() || post.isPending || !!muted}>
          Send
        </button>
      </form>
    </div>
  );
}
