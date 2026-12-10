import { eq } from 'drizzle-orm';
import { Resvg } from '@resvg/resvg-js';
import { gameConfig } from '@relic/shared';
import type { AppCtx } from '../../context';
import { seasonMilestones } from '../../db/schema';
import { currentSeason, seasonDef } from '../seasons/service';
import { trackerData } from '../tracker/service';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Wrap text to lines of at most `max` characters. */
function wrap(text: string, max: number, lines = 3): string[] {
  const out: string[] = [];
  let cur = '';
  for (const word of text.split(/\s+/)) {
    if ((cur + ' ' + word).trim().length > max) {
      out.push(cur.trim());
      cur = word;
    } else cur += ' ' + word;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.slice(0, lines);
}

function card(
  kicker: string,
  headline: string,
  footer: string,
  progress?: { have: number; total: number },
): string {
  const lines = wrap(headline, 30);
  const bar = progress
    ? Array.from(
        { length: progress.total },
        (_, i) =>
          `<rect x="${80 + i * 74}" y="470" width="62" height="18" rx="9" fill="${i < progress.have ? '#f5b83d' : '#3a3550'}"/>`,
      ).join('')
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs><radialGradient id="g" cx="80%" cy="20%" r="90%"><stop offset="0" stop-color="#3b2a5c"/><stop offset="1" stop-color="#120f1c"/></radialGradient></defs>
  <rect width="1200" height="630" fill="url(#g)"/>
  <circle cx="1020" cy="180" r="110" fill="none" stroke="#f5b83d" stroke-width="6" opacity="0.8"/>
  <path d="M1020 95 L1075 180 L1020 265 L965 180 Z" fill="#f5b83d" opacity="0.9"/>
  <text x="80" y="120" font-family="DejaVu Sans, Inter, sans-serif" font-size="30" fill="#f5b83d" letter-spacing="4">${esc(kicker.toUpperCase())}</text>
  ${lines.map((l, i) => `<text x="80" y="${220 + i * 78}" font-family="DejaVu Serif, Georgia, serif" font-size="64" font-weight="bold" fill="#f4efe6">${esc(l)}</text>`).join('\n  ')}
  ${bar}
  <text x="80" y="570" font-family="DejaVu Sans, Inter, sans-serif" font-size="28" fill="#b9b2c9">${esc(footer)}</text>
</svg>`;
}

export async function ogImage(
  ctx: AppCtx,
  kind: string,
  id: string | null,
  format: 'svg' | 'png',
): Promise<{ type: string; body: Buffer | string }> {
  const title = gameConfig.game.title;
  let svg = card(title, gameConfig.game.tagline, 'Play free in your browser');
  const season = await currentSeason(ctx.db);
  if (kind === 'milestone' && id) {
    const [m] = await ctx.db.select().from(seasonMilestones).where(eq(seasonMilestones.id, id));
    if (m) {
      const kicker =
        m.kind === 'component_crafted'
          ? 'Component forged'
          : m.kind === 'ritual_started'
            ? 'The ritual has begun'
            : m.kind === 'season_won'
              ? 'The Relic is made'
              : 'Season news';
      svg = card(kicker, m.title, `${title}`);
    }
  } else if (kind === 'season' && season) {
    const { def } = seasonDef(season);
    const t = await trackerData(ctx.db, season.id, 1);
    const top = t.players[0];
    svg = card(
      `${title} · Season ${season.number}`,
      `The race for ${def.relic.name}`,
      top ? `Leader: ${top.name} with ${top.components}/7 components` : 'No components forged yet',
      { have: top?.components ?? 0, total: def.relic.components.length },
    );
  }
  if (format === 'svg') return { type: 'image/svg+xml', body: svg };
  const png = new Resvg(svg, { font: { loadSystemFonts: true, defaultFontFamily: 'DejaVu Sans' } })
    .render()
    .asPng();
  return { type: 'image/png', body: png };
}
