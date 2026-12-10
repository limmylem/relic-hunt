import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { gameConfig, magicLinkRequest, magicVerifyQuery } from '@relic/shared';
import { MINUTE_MS } from '@relic/engine';
import type { AppCtx } from '../../context';
import { magicLinks } from '../../db/schema';
import { clock } from '../../lib/clock';
import { badRequest } from '../../lib/errors';
import { randomToken, sha256 } from '../../lib/hash';
import { parse } from '../../lib/http';
import { recordSignals } from '../abuse/signals';
import { sendMagicLink } from './mailer';
import { createSession, destroySession, SESSION_COOKIE } from './sessions';
import { findOrCreateUser } from './users';

const INVITE_COOKIE = 'relic_invite';

function setSessionCookie(ctx: AppCtx, reply: FastifyReply, token: string, expiresAt: Date) {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: ctx.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  });
}

const deviceOf = (req: FastifyRequest): string | undefined => {
  const d = req.headers['x-device-id'];
  return typeof d === 'string' && d.length <= 100 ? d : undefined;
};

async function finishLogin(
  ctx: AppCtx,
  req: FastifyRequest,
  reply: FastifyReply,
  userId: string,
  inviteCode?: string | null,
) {
  const session = await createSession(ctx.db, userId);
  setSessionCookie(ctx, reply, session.token, session.expiresAt);
  await recordSignals(ctx.db, ctx.env.SIGNAL_SALT, userId, { ip: req.ip, device: deviceOf(req) });
  if (inviteCode) {
    reply.setCookie(INVITE_COOKIE, inviteCode, {
      path: '/',
      sameSite: 'lax',
      maxAge: 7 * 24 * 3600,
    });
  }
}

export function authRoutes(app: FastifyInstance, ctx: AppCtx): void {
  const authRate = {
    rateLimit: { max: gameConfig.rateLimits.authPerMinute, timeWindow: '1 minute' },
  };
  const adminEmails = ctx.env.ADMIN_EMAILS.split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  app.post('/api/auth/magic', { config: authRate }, async (req) => {
    const body = parse(magicLinkRequest, req.body);
    const token = randomToken();
    await ctx.db.insert(magicLinks).values({
      tokenHash: sha256(token),
      email: body.email,
      inviteCode: body.inviteCode ?? null,
      expiresAt: new Date(
        clock.now().getTime() + gameConfig.sessions.magicLinkTtlMinutes * MINUTE_MS,
      ),
    });
    const link = `${ctx.env.PUBLIC_URL}/api/auth/magic/verify?token=${encodeURIComponent(token)}`;
    await sendMagicLink(ctx.env, ctx.log, body.email, link);
    return { ok: true, ...(ctx.env.DEV_ECHO_MAGIC_LINK ? { devLink: link } : {}) };
  });

  app.get('/api/auth/magic/verify', { config: authRate }, async (req, reply) => {
    const { token } = parse(magicVerifyQuery, req.query);
    const [link] = await ctx.db
      .update(magicLinks)
      .set({ usedAt: clock.now() })
      .where(
        and(
          eq(magicLinks.tokenHash, sha256(token)),
          isNull(magicLinks.usedAt),
          gt(magicLinks.expiresAt, clock.now()),
        ),
      )
      .returning();
    if (!link) return reply.redirect('/login?error=expired');
    const { user } = await findOrCreateUser(ctx.db, {
      email: link.email,
      nameHint: link.email.split('@')[0]!,
      adminEmails,
    });
    if (user.bannedAt || user.deletedAt) return reply.redirect('/login?error=blocked');
    await finishLogin(ctx, req, reply, user.id, link.inviteCode);
    return reply.redirect('/play');
  });

  app.get('/api/auth/discord', { config: authRate }, async (req, reply) => {
    if (!ctx.env.DISCORD_CLIENT_ID) throw badRequest('Discord login is not configured');
    const state = randomToken(16);
    const invite = (req.query as { invite?: string }).invite;
    reply.setCookie('relic_oauth_state', state, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 600,
      secure: ctx.env.NODE_ENV === 'production',
    });
    if (invite && /^[A-Z0-9]{4,16}$/.test(invite))
      reply.setCookie(INVITE_COOKIE, invite, { path: '/', sameSite: 'lax', maxAge: 7 * 24 * 3600 });
    const params = new URLSearchParams({
      client_id: ctx.env.DISCORD_CLIENT_ID,
      redirect_uri: `${ctx.env.PUBLIC_URL}/api/auth/discord/callback`,
      response_type: 'code',
      scope: 'identify',
      state,
    });
    return reply.redirect(`https://discord.com/oauth2/authorize?${params}`);
  });

  app.get('/api/auth/discord/callback', { config: authRate }, async (req, reply) => {
    const q = req.query as { code?: string; state?: string };
    if (!q.code || !q.state || q.state !== req.cookies['relic_oauth_state'])
      return reply.redirect('/login?error=state');
    if (!ctx.env.DISCORD_CLIENT_ID || !ctx.env.DISCORD_CLIENT_SECRET)
      throw badRequest('Discord login is not configured');
    const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: ctx.env.DISCORD_CLIENT_ID,
        client_secret: ctx.env.DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code: q.code,
        redirect_uri: `${ctx.env.PUBLIC_URL}/api/auth/discord/callback`,
      }),
    });
    if (!tokenRes.ok) return reply.redirect('/login?error=discord');
    const { access_token } = (await tokenRes.json()) as { access_token: string };
    const meRes = await fetch('https://discord.com/api/users/@me', {
      headers: { authorization: `Bearer ${access_token}` },
    });
    if (!meRes.ok) return reply.redirect('/login?error=discord');
    const me = (await meRes.json()) as { id: string; username: string };
    const { user } = await findOrCreateUser(ctx.db, {
      discordId: me.id,
      nameHint: me.username,
      adminEmails,
    });
    if (user.bannedAt || user.deletedAt) return reply.redirect('/login?error=blocked');
    await finishLogin(ctx, req, reply, user.id, null);
    reply.clearCookie('relic_oauth_state', { path: '/' });
    return reply.redirect('/play');
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await destroySession(ctx.db, token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });
}

export { INVITE_COOKIE };
