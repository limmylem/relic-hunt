# CLAUDE.md: The Last Relic

Season-based, shared-world, browser trading game. Every player races to craft
one Relic per season. Roles make only part of the chain, so players must trade.
The full design is in `docs/DESIGN.md`; decisions made along the way are in
`docs/DECISIONS.md`. Read both before changing game rules.

## Hard rules (never break)

1. **No real money in the economy.** No gambling, cash-outs, paid random boxes,
   or buying/selling items or Gold for money. Real money buys cosmetics only
   (M13, behind `features.monetisation`). `features.realMoneyPrizes` stays `false`.
2. **No pay-to-win.**
3. **Server-authoritative.** The client never decides outcomes, prices,
   quantities or randomness. All RNG is server-side and seeded.
4. **Every movement of items or Gold goes through the ledger**
   (`apps/server/src/ledger/`) inside a DB transaction. Never `UPDATE
inventory_stacks` or `item_instances.holder` directly anywhere else.
5. Never put game rules in `apps/web`. The web app only renders server state.

## Layout

```
apps/web          React + Vite + Tailwind + TanStack Query (SPA, mobile-first)
apps/server       Fastify + @fastify/websocket + Drizzle (Postgres) + pg-boss
packages/engine   Pure, deterministic, seeded game logic (no I/O, no Date.now)
packages/shared   Config (all tunables), zod schemas, shared types
docs/             DESIGN.md, DECISIONS.md, DEPLOY.md, LAUNCH_CHECKLIST.md
```

Dependency direction: `web → shared`, `server → engine → shared`. The engine
never imports from the server or reads the clock; callers pass `now`.

## Commands

```bash
pnpm install
pnpm db:up            # docker compose up -d postgres (or use any local PG16)
pnpm db:migrate       # apply migrations (apps/server/drizzle)
pnpm db:generate      # generate a migration after editing apps/server/src/db/schema.ts
pnpm dev              # server on :3000 and web on :5173 (Vite proxies /api and /ws)
pnpm test             # all Vitest suites (engine unit + server integration)
pnpm test:e2e         # Playwright smoke tests (needs a built web app + DB)
pnpm lint && pnpm typecheck && pnpm format:check
pnpm sim              # headless balancing simulation (packages/engine)
pnpm seed:dev         # create a live mini-season with a dev admin user
```

Server integration tests use `TEST_DATABASE_URL` (default
`postgres://postgres:postgres@localhost:5432/relic_test`) and run serially.

## Conventions

- **Config, not magic numbers.** Every tunable lives in
  `packages/shared/src/config/*.ts` with a comment. Code reads `config.x.y`.
- **Validation.** Every route body/query/params is parsed with a zod schema
  from `packages/shared/src/schemas`. The same schemas type the web client.
- **Transactions.** State changes run in `withTx()` (`apps/server/src/db/tx.ts`).
  Lock rows with `FOR UPDATE` in a stable order (by holder, then item key) to
  avoid deadlocks. Mutating requests must send an `Idempotency-Key` header;
  `mutate()` (`apps/server/src/lib/http.ts`) stores the response in the same transaction.
- **Ledger.** Double-entry: each movement writes a debit and a credit row
  sharing a `tx_id`. System holders (`sys:*`) are sources and sinks and keep no
  stack rows. Holders are strings: `p:<playerId>`, `g:<guildId>`,
  `e:trade:<id>`, `e:order:<id>`, `e:ritual:<id>`, `sys:gather`, `sys:npc`,
  `sys:burn`, `sys:craft`, `sys:grant`.
- **Gold is an item** (`gold`) in `inventory_stacks`. Capacity excludes Gold.
- **Lazy resolution.** Energy, actions and condition decay resolve on read
  (and from background jobs). Always pass `now` in; tests freeze time.
- **Time multiplier.** `seasons.time_multiplier` speeds up durations and regen
  for mini-seasons. Apply it only via `engine/time.ts` helpers.
- **Files small**, named for what they do. Tests live next to code (`*.test.ts`).
- Write tests for logic that moves items or Gold **before** the UI that uses it.
- After each milestone: `pnpm lint && pnpm typecheck && pnpm test`, update
  docs, commit with a clear message, and add a summary to `docs/MILESTONES.md`.
- Ambiguity → choose the simplest option within the hard rules and record it
  in `docs/DECISIONS.md`.

## Where things are

| Concern                             | Location                                               |
| ----------------------------------- | ------------------------------------------------------ |
| Tunables                            | `packages/shared/src/config/`                          |
| Recipe generator + constraints      | `packages/engine/src/recipes/`                         |
| Energy, actions, yields, decay      | `packages/engine/src/{energy,actions,decay}.ts`        |
| Market matching, NPC pricing        | `packages/engine/src/market/`                          |
| Balancing simulator                 | `packages/engine/src/sim/`                             |
| DB schema + migrations              | `apps/server/src/db/schema.ts`, `apps/server/drizzle/` |
| Ledger                              | `apps/server/src/ledger/`                              |
| Feature modules (routes + services) | `apps/server/src/modules/<feature>/`                   |
| Background jobs                     | `apps/server/src/jobs/`                                |
| Invariant checker                   | `apps/server/src/modules/integrity/`                   |
| Web pages                           | `apps/web/src/pages/`                                  |
