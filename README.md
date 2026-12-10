# The Last Relic

A season-based, shared-world browser trading game. Every season the whole
world races to forge one Relic; each role makes only part of the chain, so
players must trade. Design: `docs/DESIGN.md`. Deploying: `docs/DEPLOY.md`.

## Run it on a Mac

You need **Node 22** and **Postgres 16**. Docker is optional.

### 1. Install Node 22 and Postgres (Homebrew)

If you don't have Homebrew, install it from https://brew.sh first.

```bash
brew install node@22 postgresql@16
```

```bash
brew link --overwrite --force node@22
```

```bash
brew services start postgresql@16
```

Check with `node -v` (should print v22.x). If it still shows v20, open a new
terminal window.

### 2. Create the database

```bash
/opt/homebrew/opt/postgresql@16/bin/createdb relic
```

(On an Intel Mac the path starts with `/usr/local` instead of `/opt/homebrew`.)

### 3. Install and configure

From the `relic-hunt` folder:

```bash
pnpm install
```

```bash
cp .env.example .env
```

Then open `.env` and change the `DATABASE_URL` line to:

```
DATABASE_URL=postgres://localhost:5432/relic
```

(Homebrew's Postgres signs you in as your Mac user, with no password.)

### 4. Create a season and start the game

```bash
pnpm seed:dev
```

```bash
pnpm dev
```

Open http://localhost:5173, choose **Play**, and sign in with
`dev@example.com`. In dev mode the sign-in link appears right on the page;
click it. That account is an admin, so `/admin` works too.

The dev season runs at 60× speed: a 5-minute gather takes 5 seconds.

To try trading, sign in with a second email in a private window. Note that
two accounts on the same computer share an IP, so the anti-abuse rule
blocks trades between them until an admin unflags one in **Admin → users**.
New accounts also need to be 1 hour old before they can trade or use the
market (`packages/shared/src/config/game.ts` holds both settings).

### Using Docker instead

If you have Docker Desktop, `pnpm db:up` starts Postgres and you can keep
the default `DATABASE_URL` from `.env.example`.

## Commands

```bash
pnpm test
```

```bash
pnpm lint && pnpm typecheck
```

```bash
pnpm sim 20 50 200
```

`pnpm test:e2e` runs the browser smoke tests (needs `pnpm build` first).
