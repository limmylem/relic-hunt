import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { api, setCsrf } from './api';
import type { Catalogue, Me, Meta, PlayerState, PublicSeason } from './types';
import { useToast } from '../components/Toast';

export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      const me = await api.get<Me>('/api/me');
      setCsrf(me.csrfToken ?? null);
      return me;
    },
    staleTime: 60_000,
  });
}

export const useMeta = () =>
  useQuery({ queryKey: ['meta'], queryFn: () => api.get<Meta>('/api/meta'), staleTime: Infinity });

export const useSeason = () =>
  useQuery({
    queryKey: ['season'],
    queryFn: () => api.get<{ season: PublicSeason | null; now: string }>('/api/season/current'),
    staleTime: 30_000,
  });

export const usePlayer = (enabled = true) =>
  useQuery({
    queryKey: ['player'],
    queryFn: () => api.get<PlayerState>('/api/player'),
    enabled,
    refetchInterval: 30_000,
  });

export const useCatalogue = (enabled = true) =>
  useQuery({
    queryKey: ['catalogue'],
    queryFn: () => api.get<Catalogue>('/api/recipes'),
    enabled,
    staleTime: 60_000,
  });

/** Item key → display info. */
export function useItems() {
  const { data } = useCatalogue();
  return useMemo(() => {
    const map = new Map(data?.items.map((i) => [i.key, i]) ?? []);
    return {
      map,
      name: (key: string) => (key === 'gold' ? 'Gold' : (map.get(key)?.name ?? key)),
      get: (key: string) => map.get(key),
    };
  }, [data]);
}

/** A server mutation with toast feedback and query invalidation. */
export function useAction<TVars, TRes = unknown>(
  fn: (vars: TVars) => Promise<TRes>,
  opts: { invalidate?: QueryKey[]; success?: string | ((r: TRes) => string) } = {},
) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (res) => {
      for (const k of opts.invalidate ?? [['player']]) void qc.invalidateQueries({ queryKey: k });
      if (opts.success)
        toast.push(typeof opts.success === 'function' ? opts.success(res) : opts.success, 'ok');
    },
    onError: (err: Error) => toast.push(err.message, 'error'),
  });
}

/** Re-render every `ms` (for countdowns). */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export { api };
