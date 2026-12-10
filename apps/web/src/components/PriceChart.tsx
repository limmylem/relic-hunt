/** Tiny dependency-free SVG line chart of fill prices. */
export function PriceChart({ points }: { points: { price: number; at: string; npc: boolean }[] }) {
  const pts = points.filter((p) => !p.npc);
  if (pts.length < 2)
    return <p className="text-sm text-mist-500">Not enough player trades to chart yet.</p>;
  const W = 600;
  const H = 160;
  const pad = 24;
  const prices = pts.map((p) => p.price);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const span = hi - lo || 1;
  const x = (i: number) => pad + (i / (pts.length - 1)) * (W - pad * 2);
  const y = (v: number) => H - pad - ((v - lo) / span) * (H - pad * 2);
  const d = pts
    .map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.price).toFixed(1)}`)
    .join(' ');
  const last = pts[pts.length - 1]!;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-40 w-full"
      role="img"
      aria-label={`Price history, last ${last.price} Gold, range ${lo} to ${hi}`}
    >
      <line
        x1={pad}
        x2={W - pad}
        y1={y(hi)}
        y2={y(hi)}
        className="stroke-ink-700"
        strokeDasharray="4 4"
      />
      <line
        x1={pad}
        x2={W - pad}
        y1={y(lo)}
        y2={y(lo)}
        className="stroke-ink-700"
        strokeDasharray="4 4"
      />
      <text x={2} y={y(hi) + 4} className="fill-mist-500 text-[11px]">
        {hi}
      </text>
      <text x={2} y={y(lo) + 4} className="fill-mist-500 text-[11px]">
        {lo}
      </text>
      <path d={d} fill="none" className="stroke-gold-400" strokeWidth={2} strokeLinejoin="round" />
      <circle cx={x(pts.length - 1)} cy={y(last.price)} r={4} className="fill-gold-400" />
    </svg>
  );
}
