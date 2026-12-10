import { gameConfig } from '@relic/shared';
import type { AppCtx } from '../../context';
import { currentSeason, seasonDef } from '../seasons/service';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface PageMeta {
  title: string;
  description: string;
  image?: string;
}

/** Page-specific meta for link previews (the SPA cannot set these itself). */
export async function metaFor(ctx: AppCtx, url: string): Promise<PageMeta> {
  const base = ctx.env.PUBLIC_URL;
  const title = gameConfig.game.title;
  const path = url.split('?')[0]!;
  const milestone = /[?&]m=([0-9a-f-]{36})/.exec(url)?.[1];
  if (path.startsWith('/watch') || path === '/') {
    const season = await currentSeason(ctx.db);
    const name = season ? seasonDef(season).def.relic.name : 'the Relic';
    return {
      title: `${title}: the race for ${name}`,
      description:
        'Watch the world race to forge one legendary Relic. Live tracker, clues and events.',
      image: milestone
        ? `${base}/api/public/og/milestone.png?id=${milestone}`
        : `${base}/api/public/og/season.png`,
    };
  }
  const recap = /^\/recap\/(\d+)/.exec(path);
  if (recap)
    return {
      title: `${title}: Season ${recap[1]} recap`,
      description: 'How the Relic was won.',
      image: `${base}/api/public/og/season.png`,
    };
  return {
    title,
    description: gameConfig.game.tagline,
    image: `${base}/api/public/og/default.png`,
  };
}

export async function injectMeta(ctx: AppCtx, url: string, html: string): Promise<string> {
  const m = await metaFor(ctx, url);
  const image = m.image ?? `${ctx.env.PUBLIC_URL}/api/public/og/default.png`;
  const tags = [
    `<meta property="og:title" content="${esc(m.title)}" />`,
    `<meta property="og:description" content="${esc(m.description)}" />`,
    `<meta property="og:image" content="${esc(image)}" />`,
    `<meta property="og:url" content="${esc(ctx.env.PUBLIC_URL + url)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="description" content="${esc(m.description)}" />`,
  ].join('\n    ');
  return html
    .replace('<!--og-->', tags)
    .replace(/<title>.*<\/title>/, `<title>${esc(m.title)}</title>`);
}
