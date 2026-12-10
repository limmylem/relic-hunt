import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { PageTitle } from '../components/ui';

const ERRORS: Record<string, string> = {
  expired: 'That link has expired or was already used. Ask for a new one.',
  blocked: 'This account cannot sign in.',
  state: 'Sign-in was interrupted. Please try again.',
  discord: 'Discord sign-in failed. Please try again.',
};

export function Login() {
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [invite, setInvite] = useState(params.get('invite') ?? '');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [devLink, setDevLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    params.get('error') ? (ERRORS[params.get('error')!] ?? 'Sign-in failed') : null,
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState('sending');
    setError(null);
    try {
      const res = await api.post<{ ok: boolean; devLink?: string }>('/api/auth/magic', {
        email,
        ...(invite ? { inviteCode: invite.toUpperCase() } : {}),
      });
      setDevLink(res.devLink ?? null);
      setState('sent');
    } catch (err) {
      setError((err as Error).message);
      setState('idle');
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <PageTitle title="Sign in" sub="No password needed. We email you a sign-in link." />
      <form onSubmit={submit} className="card space-y-4">
        <div>
          <label className="label" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            className="input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div>
          <label className="label" htmlFor="invite">
            Invite code (optional)
          </label>
          <input
            id="invite"
            className="input uppercase"
            value={invite}
            onChange={(e) => setInvite(e.target.value)}
            placeholder="Gives you and your friend bonus energy"
          />
        </div>
        <button className="btn-primary w-full" disabled={state === 'sending'}>
          {state === 'sending' ? 'Sending…' : 'Email me a link'}
        </button>
        {state === 'sent' && (
          <p className="text-sm text-moss-500">Check your inbox for the sign-in link.</p>
        )}
        {devLink && (
          <a
            href={devLink}
            className="block break-all rounded-lg bg-ink-800 p-3 text-sm text-gold-400"
            data-testid="dev-link"
          >
            Dev mode: open sign-in link
          </a>
        )}
        {error && (
          <p role="alert" className="text-sm text-ember-500">
            {error}
          </p>
        )}
        <div className="flex items-center gap-3 text-xs text-mist-500">
          <span className="h-px flex-1 bg-ink-700" />
          or
          <span className="h-px flex-1 bg-ink-700" />
        </div>
        <a
          href={`/api/auth/discord${invite ? `?invite=${encodeURIComponent(invite.toUpperCase())}` : ''}`}
          className="btn-ghost w-full"
        >
          Continue with Discord
        </a>
      </form>
    </div>
  );
}
