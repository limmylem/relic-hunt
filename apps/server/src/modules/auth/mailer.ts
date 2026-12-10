import nodemailer from 'nodemailer';
import type { Env } from '../../env';
import type { FastifyBaseLogger } from 'fastify';

/** Send a magic link by SMTP, or log it when SMTP is not configured (dev). */
export async function sendMagicLink(
  env: Env,
  log: FastifyBaseLogger,
  email: string,
  link: string,
): Promise<void> {
  if (!env.SMTP_URL) {
    log.info({ email, link }, 'magic link (SMTP not configured)');
    return;
  }
  const transport = nodemailer.createTransport(env.SMTP_URL);
  await transport.sendMail({
    from: env.MAIL_FROM,
    to: email,
    subject: 'Your sign-in link for The Last Relic',
    text: `Sign in: ${link}\n\nThis link expires soon. If you did not ask for it, ignore this email.`,
  });
}
