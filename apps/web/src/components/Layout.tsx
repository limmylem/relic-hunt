import { NavLink, Outlet, Link } from 'react-router-dom';
import { useMe, useMeta, useSeason } from '../lib/hooks';
import { useLiveUpdates } from '../lib/live';

const NAV = [
  { to: '/play', label: 'Home', icon: '◈' },
  { to: '/craft', label: 'Craft', icon: '⚒' },
  { to: '/market', label: 'Market', icon: '⚖' },
  { to: '/trades', label: 'Trades', icon: '⇄' },
  { to: '/guild', label: 'Guild', icon: '⚑' },
];
const MORE = [
  { to: '/inventory', label: 'Inventory' },
  { to: '/world', label: 'World' },
  { to: '/feed', label: 'Clues & events' },
  { to: '/chat', label: 'Chat' },
  { to: '/watch', label: 'Tracker' },
  { to: '/hall-of-fame', label: 'Hall of fame' },
  { to: '/settings', label: 'Settings' },
];

export function Layout() {
  useLiveUpdates();
  const me = useMe();
  const meta = useMeta();
  const season = useSeason();
  const user = me.data?.user;
  const s = season.data?.season;
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col md:flex-row">
      <a href="#main" className="sr-only focus:not-sr-only">
        Skip to content
      </a>
      <aside className="hidden w-56 shrink-0 flex-col gap-1 border-r border-ink-800 p-4 md:flex">
        <Link to="/" className="mb-4 font-display text-xl font-bold text-gold-400">
          {meta.data?.title ?? 'The Last Relic'}
        </Link>
        {user ? (
          <>
            {[...NAV, ...MORE].map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                className={({ isActive }) =>
                  `rounded-lg px-3 py-2 text-sm ${isActive ? 'bg-ink-800 text-gold-400' : 'text-mist-400 hover:text-parchment-100'}`
                }
              >
                {n.label}
              </NavLink>
            ))}
            {user.isAdmin && (
              <NavLink to="/admin" className="rounded-lg px-3 py-2 text-sm text-ember-500">
                Admin
              </NavLink>
            )}
          </>
        ) : (
          <>
            <NavLink to="/watch" className="rounded-lg px-3 py-2 text-sm text-mist-400">
              Watch the race
            </NavLink>
            <NavLink to="/hall-of-fame" className="rounded-lg px-3 py-2 text-sm text-mist-400">
              Hall of fame
            </NavLink>
            <NavLink to="/login" className="btn-primary mt-2">
              Play free
            </NavLink>
          </>
        )}
        <div className="mt-auto pt-6 text-xs text-mist-500">
          <Link to="/terms" className="hover:underline">
            Terms
          </Link>{' '}
          ·{' '}
          <Link to="/privacy" className="hover:underline">
            Privacy
          </Link>
        </div>
      </aside>

      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-ink-800 bg-ink-950/95 px-4 py-3 backdrop-blur md:hidden">
        <Link to="/" className="font-display text-lg font-bold text-gold-400">
          {meta.data?.title ?? 'The Last Relic'}
        </Link>
        {user ? (
          <details className="relative">
            <summary className="btn-ghost list-none px-3">More</summary>
            <nav className="absolute right-0 mt-2 flex w-48 flex-col rounded-xl border border-ink-700 bg-ink-900 p-2 shadow-xl">
              {MORE.map((n) => (
                <Link
                  key={n.to}
                  to={n.to}
                  className="rounded-lg px-3 py-2 text-sm hover:bg-ink-800"
                >
                  {n.label}
                </Link>
              ))}
              {user.isAdmin && (
                <Link to="/admin" className="rounded-lg px-3 py-2 text-sm text-ember-500">
                  Admin
                </Link>
              )}
            </nav>
          </details>
        ) : (
          <Link to="/login" className="btn-primary">
            Play free
          </Link>
        )}
      </header>

      <main id="main" className="min-w-0 flex-1 p-4 pb-24 md:p-6">
        {s?.status === 'paused' && (
          <div className="mb-4 rounded-xl border border-ember-500/50 bg-ember-500/10 p-3 text-sm">
            The season is paused: {s.pausedReason}
          </div>
        )}
        {s?.status === 'ritual' && (
          <Link
            to="/watch"
            className="mb-4 block rounded-xl border border-gold-400/60 bg-gold-400/10 p-3 text-sm text-gold-400"
          >
            A ritual is under way at the Altar. Watch the countdown →
          </Link>
        )}
        <Outlet />
      </main>

      {user && (
        <nav
          aria-label="Main"
          className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-ink-800 bg-ink-950/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
        >
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              className={({ isActive }) =>
                `flex flex-col items-center py-2 text-xs ${isActive ? 'text-gold-400' : 'text-mist-400'}`
              }
            >
              <span aria-hidden className="text-lg leading-none">
                {n.icon}
              </span>
              {n.label}
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  );
}
