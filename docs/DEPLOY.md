# Deploying The Last Relic

One container serves the API, the WebSocket (`/ws`) and the built web app.
It needs PostgreSQL 16. Migrations run automatically on boot.

## Environment

See `.env.example`. In production you must set:

| Variable                                     | Notes                                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------------------------- |
| `NODE_ENV`                                   | `production`                                                                           |
| `DATABASE_URL`                               | Postgres connection string (use SSL if the provider requires it).                      |
| `PUBLIC_URL`                                 | e.g. `https://relic.example.com`. Used in magic links, OAuth redirects and share tags. |
| `SIGNAL_SALT`                                | Long random secret (`openssl rand -hex 32`). Boot fails if left at the dev default.    |
| `SMTP_URL`, `MAIL_FROM`                      | For magic-link email (any SMTP provider).                                              |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Optional Discord login. Redirect URL: `${PUBLIC_URL}/api/auth/discord/callback`.       |
| `ADMIN_EMAILS`                               | Comma-separated; these become admins on first sign-in.                                 |
| `DISCORD_WEBHOOK_URL`                        | Optional: posts clues and milestones to a channel.                                     |
| `ERROR_WEBHOOK_URL`                          | Optional error reporting.                                                              |

`DEV_ECHO_MAGIC_LINK` must stay `false`; boot fails in production otherwise.
Secrets live only in the platform's secret store, never in the repo.

## Fly.io

```bash
fly launch --no-deploy            # pick a name and region; keep the Dockerfile
fly postgres create               # or use any managed Postgres 16
fly postgres attach <pg-app>      # sets DATABASE_URL
fly secrets set SIGNAL_SALT=$(openssl rand -hex 32) PUBLIC_URL=https://<app>.fly.dev \
  SMTP_URL=smtp://user:pass@smtp.example.com:587 ADMIN_EMAILS=you@example.com
fly deploy
```

In `fly.toml` set `internal_port = 3000`, a health check on `GET /api/health`,
and keep **one** machine at first: WebSocket pushes are per-process. To run several
machines, add a Postgres `LISTEN/NOTIFY` fan-out to `ws/hub.ts` first. Background
jobs (pg-boss) are safe with several machines.

## Railway

1. New project → Deploy from GitHub repo (it detects the `Dockerfile`).
2. Add the PostgreSQL plugin; reference its `DATABASE_URL` in the service variables.
3. Add the other variables above. Set the health check path to `/api/health`.

## Backups

- Turn on the provider's daily snapshots (Fly Postgres: `fly postgres backup`; Railway: Backups tab).
- Also run a nightly logical dump to separate storage, e.g. a scheduled job running
  `pg_dump --format=custom "$DATABASE_URL" > relic-$(date +%F).dump` and uploading to object storage.
  Keep 14 daily and 8 weekly copies.
- Test a restore into a scratch database before launch, and once a season.
- The ledger is append-only, so the invariant checker (`POST /api/admin/seasons/:id/invariants`)
  is a quick way to confirm a restored database is consistent.

## Running a season

1. Sign in with an `ADMIN_EMAILS` address and open `/admin`.
2. Run a few simulations (`simulate` tab) at the expected player count.
3. Create the season with a start time; registration opens immediately.
4. Schedule clues; check alerts and metrics daily. The invariant checker runs every
   10 minutes and pauses the season if the ledger ever disagrees with balances.
