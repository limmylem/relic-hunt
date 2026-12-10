# Milestones

Each entry says what works, what is stubbed and which decisions were made
(numbers refer to `DECISIONS.md`). MVP is M0–M8.

## M0: Tooling

**Works:** pnpm monorepo (`apps/web`, `apps/server`, `packages/engine`, `packages/shared`), strict TypeScript, ESLint (bans `Math.random`/`Date.now` in the engine), Prettier, Vitest, docker-compose Postgres, CLAUDE.md, DESIGN.md.
**Decisions:** 1, 2.

## M1: Auth, seasons, roles

**Works:** email magic links and Discord OAuth, cookie sessions, CSRF double-submit header, rate limits, idempotency keys stored in the same transaction, season lifecycle (scheduled → registration → live → ritual → ended → archived), join with role and region, one role change per season, invite codes with bonus energy, multi-account signals (salted hashes).
**Stubbed:** email sending needs `SMTP_URL` (links are logged otherwise).

## M2: Recipe generator

**Works:** seeded generator for 12 intermediates, 7 components and the Relic with a constraint validator (every role needed, rares from two roles, no cycles, cost band) and a difficulty report; 40-seed property tests; progressive reveal (own role, clues, explorer hints).
**Decisions:** 9.

## M3: Energy, actions, gathering

**Works:** lazy energy regen with a cap, catch-up bonus, daily bonus, action queue (1 running + 3 queued), cancel and refund of the last queued action, gather yields with region bonus, events, miner rare perk and stray rares; resolution on read and by a background job.

## M4: Inventory, crafting, unique items

**Works:** capacity and storage upgrades, condition decay and repair, crafting with smith perk and partial refunds on failure, unique component instances with crafter signature and provenance.
**Decisions:** 5, 6, 7, 10.

## M5: Ledger, NPC, market, invariants

**Works:** double-entry ledger with string holders, order book with price-time matching at the maker's price, burned fees, escrowed orders, NPC merchant with spread, drift and daily volume, an invariant checker every 10 minutes that pauses the season and raises an alert on any mismatch.
**Decisions:** 3, 4, 8, 13.

## M6: Trades and gifts

**Works:** direct offers (up to 10 lines each side) with escrow on create and an atomic swap on accept, decline, cancel and expiry refunds, gifts with daily caps, account-age gates, a linked-account block.
**Decisions:** 11, 18.

## M7: Guilds, vault, chat, moderation

**Works:** create, invite, ranks, kick, leave, a shared vault with an audit log, world and guild chat with a word filter and history, reports, admin mute, ban, freeze and flag.

## M8: Ritual, season end, hall of fame, reset

**Works:** the Altar ritual locks 7 components into escrow with a public countdown; completion mints the Relic, ends the season, records results, awards winner and contributor cosmetics, writes the hall of fame and schedules the next season. An anti-stall tier eases difficulty if nobody progresses.
**Decisions:** 14, 15.

## M9: Clues, events, tracker, spectator

**Works:** scheduled and automatic clues, private explorer hints, random and admin world events (early intel for explorers), a public race tracker with an anonymity option, a spectator page, milestones, Discord webhook, server-injected Open Graph tags and PNG share cards.
**Decisions:** 21.

## M10: Simulator

**Works:** headless bot simulation (guild, trader, generalist, hoarder strategies), `pnpm sim`, also runnable from the admin console. Results with the final config (4 seeds each):

| Players | Days to Relic          |
| ------- | ---------------------- |
| 20      | 10.4, 16.7, 16.3, 10.3 |
| 50      | 13.1, 8.9, 13.4, 10.7  |
| 200     | 10.1, 7.4, 8.4, 11.7   |

Guilds win every run; solo strategies barely progress; hoarders never win; every role is needed. Gold grows about 3–5× over a season in the simulator, partly because it does not model repair, storage or altar sinks.
**Decisions:** 12, 16, 17.

## M11: Web app polish

**Works:** mobile-first React app with every page: onboarding, dashboard, inventory, workshop, market (order book, SVG price chart, NPC), trades (with a confirmation screen), gifts, guild and vault, chat with reports, clues and events feed, world map, spectator, hall of fame, season recap, profiles, settings (profile, anonymity, cosmetics, data export, account deletion), draft legal pages. Live updates over WebSocket invalidate queries; the client never computes outcomes.
**Tests:** Playwright smoke tests (spectator page; sign up, join, gather, workshop, two-player trade).
**Decisions:** 19, 20.

## M12: Admin and launch

**Works:** admin console (seasons, graph and difficulty, invariants, pause, resume, end, simulation, clues, events, announcements, metrics, alerts, reports, users, ledger lookup, audit log), `pnpm seed:dev`, Dockerfile, `.env.example`, GitHub Actions CI (format, lint, typecheck, tests, build, e2e, audit, simulation, Docker build), `DEPLOY.md`, `LAUNCH_CHECKLIST.md`.
**Stubbed:** legal text needs a lawyer.

## M13: Cosmetics shop, season pass, Stripe

**Not built, by design (post-traction).** Earned cosmetics and equipping work now. A shop listing exists behind `features.monetisation` (off). No payment code. `features.realMoneyPrizes` stays `false`.
