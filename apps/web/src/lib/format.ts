export function duration(ms: number): string {
  if (ms <= 0) return 'now';
  const s = Math.ceil(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec.toString().padStart(2, '0')}s`;
  return `${sec}s`;
}

export const ago = (iso: string, now = Date.now()) =>
  `${duration(now - new Date(iso).getTime())} ago`;

export const tierLabel: Record<number, string> = {
  1: 'Raw',
  2: 'Intermediate',
  3: 'Component',
  4: 'Relic',
};
export const tierColor: Record<number, string> = {
  1: 'text-parchment-300',
  2: 'text-sky-400',
  3: 'text-gold-400',
  4: 'text-ember-500',
};
