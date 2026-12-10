import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { tierColor } from '../lib/format';
import { useItems } from '../lib/hooks';

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-3 p-6 text-mist-400">
      <span className="size-4 animate-spin rounded-full border-2 border-gold-400 border-t-transparent" />
      {label}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-ink-600 p-6 text-center">
      <p className="font-semibold text-parchment-300">{title}</p>
      {children && <div className="mt-2 text-sm text-mist-400">{children}</div>}
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  return (
    <div className="rounded-xl border border-ember-500/50 bg-ember-500/10 p-4 text-sm text-ember-500">
      {error instanceof Error ? error.message : 'Something went wrong'}
    </div>
  );
}

export function PageTitle({
  title,
  sub,
  right,
}: {
  title: string;
  sub?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
      <div>
        <h1 className="text-2xl font-bold text-parchment-100 md:text-3xl">{title}</h1>
        {sub && <p className="mt-1 text-sm text-mist-400">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

export function Section({
  title,
  children,
  right,
}: {
  title: string;
  children: ReactNode;
  right?: ReactNode;
}) {
  return (
    <section className="card">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

export function ItemLabel({
  itemKey,
  qty,
  condition,
}: {
  itemKey: string;
  qty?: number;
  condition?: number;
}) {
  const items = useItems();
  const it = items.get(itemKey);
  return (
    <span className="inline-flex items-center gap-1.5">
      {qty !== undefined && <span className="tabular-nums text-mist-400">{qty}×</span>}
      <span
        className={`${it ? tierColor[it.tier] : itemKey === 'gold' ? 'text-gold-400' : ''} ${it?.rare ? 'italic' : ''}`}
      >
        {items.name(itemKey)}
      </span>
      {it?.rare && <span className="chip border-gold-400/50 text-gold-400">rare</span>}
      {condition !== undefined && condition < 100 && (
        <span className={`text-xs ${condition < 50 ? 'text-ember-500' : 'text-mist-500'}`}>
          {Math.round(condition)}%
        </span>
      )}
    </span>
  );
}

export function Meter({
  value,
  max,
  color = 'bg-gold-400',
  label,
}: {
  value: number;
  max: number;
  color?: string;
  label: string;
}) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={max}
      className="h-2.5 w-full overflow-hidden rounded-full bg-ink-700"
    >
      <div className={`h-full rounded-full ${color} transition-all`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function RelicPips({ have, total = 7 }: { have: number; total?: number }) {
  return (
    <span className="inline-flex gap-1" aria-label={`${have} of ${total} components`}>
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={`h-2.5 w-4 rounded-full ${i < have ? 'bg-gold-400' : 'bg-ink-600'}`}
        />
      ))}
    </span>
  );
}

export const PlayerLink = ({ name }: { name: string }) => (
  <Link
    className="text-parchment-100 underline-offset-2 hover:underline"
    to={`/u/${encodeURIComponent(name)}`}
  >
    {name}
  </Link>
);
