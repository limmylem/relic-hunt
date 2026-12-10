import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import './styles.css';
import { Layout } from './components/Layout';
import { ToastProvider } from './components/Toast';
import { Loading } from './components/ui';
import { useMe } from './lib/hooks';
import { Landing } from './pages/Landing';
import { Login } from './pages/Login';
import { Play } from './pages/Play';
import { Inventory } from './pages/Inventory';
import { Craft } from './pages/Craft';
import { Market, MarketItem } from './pages/Market';
import { Trades } from './pages/Trades';
import { Guild } from './pages/Guild';
import { Chat } from './pages/Chat';
import { Watch } from './pages/Watch';
import { Feed } from './pages/Feed';
import { HallOfFame, Recap } from './pages/HallOfFame';
import { Profile } from './pages/Profile';
import { Settings } from './pages/Settings';
import { World } from './pages/World';
import { Privacy, Terms } from './pages/Legal';

const Admin = lazy(() => import('./pages/Admin'));

const qc = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (n, err) => n < 2 && !(err as { status?: number }).status,
      refetchOnWindowFocus: true,
    },
  },
});

function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe();
  const loc = useLocation();
  if (me.isLoading) return <Loading />;
  if (!me.data?.user)
    return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;
  return <>{children}</>;
}

const authed = (el: ReactNode) => <RequireAuth>{el}</RequireAuth>;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<Landing />} />
              <Route path="login" element={<Login />} />
              <Route path="watch" element={<Watch />} />
              <Route path="hall-of-fame" element={<HallOfFame />} />
              <Route path="recap/:number" element={<Recap />} />
              <Route path="u/:name" element={<Profile />} />
              <Route path="terms" element={<Terms />} />
              <Route path="privacy" element={<Privacy />} />
              <Route path="play" element={authed(<Play />)} />
              <Route path="inventory" element={authed(<Inventory />)} />
              <Route path="craft" element={authed(<Craft />)} />
              <Route path="market" element={authed(<Market />)} />
              <Route path="market/:item" element={authed(<MarketItem />)} />
              <Route path="trades" element={authed(<Trades />)} />
              <Route path="guild" element={authed(<Guild />)} />
              <Route path="chat" element={authed(<Chat />)} />
              <Route path="feed" element={authed(<Feed />)} />
              <Route path="world" element={authed(<World />)} />
              <Route path="settings" element={authed(<Settings />)} />
              <Route
                path="admin/*"
                element={authed(
                  <Suspense fallback={<Loading />}>
                    <Admin />
                  </Suspense>,
                )}
              />
              <Route path="*" element={<div className="card">Page not found.</div>} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
