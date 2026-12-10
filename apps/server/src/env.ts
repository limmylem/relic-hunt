import { z } from 'zod';

/** Environment variables, validated at boot. Secrets only ever come from here. */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().url().default('postgres://postgres:postgres@localhost:5432/relic'),
  /** Public base URL of the site, used in magic links, OAuth redirects and OG tags. */
  PUBLIC_URL: z.string().url().default('http://localhost:5173'),
  /** Secret for hashing IPs and device ids (multi-account heuristics). */
  SIGNAL_SALT: z.string().min(8).default('dev-signal-salt-change-me'),
  DISCORD_CLIENT_ID: z.string().optional(),
  DISCORD_CLIENT_SECRET: z.string().optional(),
  /** Optional: posts clues and milestones to a Discord channel. */
  DISCORD_WEBHOOK_URL: z.string().url().optional(),
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('The Last Relic <no-reply@example.com>'),
  /** Dev only: return magic links in the API response instead of emailing them. */
  DEV_ECHO_MAGIC_LINK: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** Comma-separated emails that become admins on first login. */
  ADMIN_EMAILS: z.string().default(''),
  /** Disable background jobs (tests call job handlers directly). */
  DISABLE_JOBS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** Optional error tracking hook (e.g. a Sentry-compatible DSN), see lib/errors-hook.ts. */
  ERROR_WEBHOOK_URL: z.string().url().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Directory of the built web app to serve (production). */
  WEB_DIST: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Blank values in .env (e.g. `DISCORD_WEBHOOK_URL=`) mean "not set".
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ''),
  );
  const parsed = schema.safeParse(cleaned);
  if (!parsed.success) {
    console.error('Invalid environment:', parsed.error.flatten().fieldErrors);
    throw new Error('Invalid environment variables');
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production') {
    if (env.SIGNAL_SALT.startsWith('dev-')) throw new Error('Set SIGNAL_SALT in production');
    if (env.DEV_ECHO_MAGIC_LINK) throw new Error('DEV_ECHO_MAGIC_LINK must be false in production');
  }
  return env;
}
