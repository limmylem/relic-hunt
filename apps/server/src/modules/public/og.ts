import { gameConfig } from '@relic/shared';
import type { AppCtx } from '../../context';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface PageMeta {
  title: string;
  description: string;
  image?: string;
}

/** Page-specific meta; extended by the public module (spectator, recap). */
export async function metaFor(_ctx: AppCtx, _url: string): Promise<PageMeta> {
  return { title: gameConfig.game.title, description: gameConfig.game.tagline };
}

export async function injectMeta(ctx: AppCtx, url: string, html: string): Promise<string> {
  const m = await metaFor(ctx, url);
  const image = m.image ?? `${ctx.env.PUBLIC_URL}/api/public/og/default.svg`;
  const tags = [
    `<meta property="og:title" content="${esc(m.title)}" />`,
    `<meta property="og:description" content="${esc(m.description)}" />`,
    `<meta property="og:image" content="${esc(image)}" />`,
    `<meta property="og:url" content="${esc(ctx.env.PUBLIC_URL + url)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="description" content="${esc(m.description)}" />`,
  ].join('\n    ');
  return html.replace('<!--og-->', tags).replace(/<title>.*<\/title>/, `<title>${esc(m.title)}</title>`);
}
