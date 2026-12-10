# The Last Relic: Design Document

_Working title; the display name lives in `config.game.title`._

## 1. Pitch

A free-to-play browser game played in **seasons**. Every player in the world
races to craft one legendary item, **the Relic**. Nobody can make it alone:
each player picks a **role** that can do only part of the production chain, so
the Relic's seven **components** can only be assembled by trading and teaming
up. The season ends the moment someone completes the Relic ritual. The world
resets, the winner and contributors enter the **hall of fame**, and a new
season starts with a new, randomly generated recipe graph.

### Goals (priority order)

1. **Forced interdependence**, so players trade, form guilds and recruit friends.
2. **A race that is fun to watch and easy to market**: public tracker,
   scheduled clues, shareable moments.
3. **A rock-solid, server-authoritative economy** where nothing can be duplicated.
4. **Cheap to run, fast to ship**: one Node server, one Postgres, no Redis.

### Hard rules

- No real-money gambling, cash-outs or paid randomised boxes. Items and Gold
  can never be bought or sold for real money. Real-money prizes are out of
  scope (`features.realMoneyPrizes = false`, not implemented).
- No pay-to-win. Money buys cosmetics only.
- The server is authoritative over outcomes, prices, quantities and randomness.
- Every movement of items or currency goes through the double-entry ledger in a
  DB transaction.

## 2. Player experience

Sign up (Discord or email magic link) → choose a role for the current season →
dashboard with energy, the running action, the queue, inventory and the live
Relic Progress tracker. Queue timed actions (gather, craft), sell surplus on
the market, discover that needed intermediates come from other roles, post
trade offers, join a guild, pool resources, chase the seven components. Public
clues and world events keep the season moving. When someone starts the final
ritual, everyone sees a 15-minute countdown; when it completes the season ends
and the hall of fame updates.

## 3. Content model

### Roles

| Role     | Home raws                           | Perk                                                         |
| -------- | ----------------------------------- | ------------------------------------------------------------ |
| Miner    | Iron Ore, Stone, Crystal            | Higher rare-find chance                                      |
| Explorer | Herbs, Timber, Lore Fragments       | Sees world events early; can reveal clue hints               |
| Smith    | Coal, Clay, Sand                    | Faster crafting, lower failure chance                        |
| Trader   | Salt, Cloth, Spice (via trade runs) | Lower market fees; can open escrow contracts and bulk orders |

One role per player per season. One role change per season, at a high energy
cost (`config.roles.changeEnergyCost`) plus Gold (`config.economy.sinks.roleChange`).

### Tiers

- **T1 raw** (12 base types, 3 per role). Each has a **rare variant** dropped
  at a low chance. Rares are needed for components. Each rare is obtainable by
  at least two roles: its home role, plus a secondary "stray find" role chosen
  by the season generator.
- **T2 intermediates** (12 per season, 3 per role). Crafted by one role from
  2–3 raw inputs, at least one from another role's domain. Stackable, with a
  stack-level condition.
- **T3 components** (7 per season). Crafted by one role from 2–3
  intermediates (from at least two different roles) plus 1 rare raw. Unique
  **item instances** with condition and provenance (crafter, time, owner chain).
- **The Relic** (1 per season). Crafted at the Altar from all 7 components plus
  a large energy cost and a Gold fee (sink).

All content is data: base resources and role definitions are in config; T2/T3
items, names and recipes are generated per season.

## 4. Seasonal recipe generator (`packages/engine/src/recipes`)

`generateSeason(seed, config) → SeasonDefinition` is pure and deterministic.

**Output:** item types (key, tier, role, display name from the season's themed
skin), recipes, rare-source map, the Relic definition, and a difficulty report.

**Constraints** (`validateSeason` checks each and the tests enforce them):

1. Every recipe is solvable from raws (all inputs reachable, topological order exists).
2. No cycles.
3. No role can produce the Relic alone (cross-role inputs exist for every component).
4. Every role crafts at least one component.
5. Each component needs intermediates from at least 2 different roles.
6. Every rare variant is obtainable by at least 2 roles.
7. Total raw cost of the Relic lies within `config.recipes.rawCostBand`.

The generator retries with derived seeds (`seed#attempt`) until all constraints
hold, or throws after `config.recipes.maxAttempts`.

**Difficulty report** (stored on the season, admin-only): raw cost per role,
total raw cost, critical path length (sequential action-minutes along the
longest chain), cross-role trade dependency counts, components per role.

**Progressive reveal:** players see recipes their role can craft, plus recipes
revealed by published clues. The full graph is admin-only.

## 5. Energy and timed actions

- Energy max 100, regen 1 per 4 minutes, capped (no offline banking beyond max).
- Late-joiner **catch-up bonus**: on joining, a player gets bonus energy
  proportional to how late they joined, which decays linearly to zero over
  `config.energy.catchUp.decayDays`. Bonus is spent before regular energy.
- **Invite codes** grant both inviter and invitee an energy boost (never items
  or Gold) once the invitee completes their first action; capped per inviter.
- Actions are rows (`action_queue`) with start time, duration and a
  server-computed result. One active action plus a queue (default 3). Energy is
  charged at enqueue. Actions resolve lazily on read and via a minutely job.
- **Gather**: ~10 energy, ~5 minutes, random yield + small rare chance.
- **Craft**: 5–25 energy by tier, 2–60 minutes. Small failure chance (reduced
  by Smith perk) refunds part of the inputs. Inputs are consumed at enqueue
  (moved to `sys:craft`), so they cannot be traded while crafting.
- Seasons have a `time_multiplier` (mini-seasons) that speeds durations and regen.

## 6. Economy

- **Gold** is the only currency. It cannot be bought with real money.
- **Market**: per-item order book, limit orders (buy and sell), instant buy of
  listed items (a marketable limit order). Price-time priority. 5% fee on the
  seller's proceeds, **burned** (moved to `sys:burn`). Traders pay a reduced fee.
  Buy orders escrow Gold; sell orders escrow items. Price history recorded per fill.
- **NPC traders**: always-on buy and sell quotes for raws and intermediates
  with wide spreads and limited daily volume. Price drifts with net NPC flow.
  NPC buys are a **faucet**; NPC sells are a **sink**.
- **Faucets**: NPC purchases, starting Gold, daily login energy (energy, not Gold).
- **Sinks**: market fees, repairs, storage upgrades, role change, Altar fee.
- **Anti-hoarding**: intermediates and components decay ~1%/day; repair costs
  Gold and raws. Inventory capacity is capped and can be raised with Gold.
- **Anti-stall**: after configured day thresholds, auto world events boost
  yields and rare rates, and auto clues reveal more of the graph.
- **World events**: yield boosts, demand surges (NPC buy price up), rare rushes.
  Announced on the public feed; Explorers see them `explorerEarlyMinutes` early.

## 7. Trading, guilds, social

- **Trades**: offer → counterparty sees full details → both accept → atomic
  swap. Offered items are locked in escrow (`e:trade:<id>`) when the offer is
  created; the counterparty's items are locked when they accept. Cancel or
  expiry returns escrow. Trade history.
- **Gifting**: one-way transfer, limited for new accounts (min account age,
  daily cap).
- **Guilds** (per season): create, invite, join, roles (leader, officer,
  member), shared vault with permissioned withdrawals (officers+, or members up
  to a daily limit) and an audit log, guild chat, combined Relic progress.
- **Chat**: global and guild, rate-limited, profanity-filtered, report and mute.
- **Profile**: role, guild, season stats, equipped cosmetics.

## 8. Ledger and integrity

- `ledger_entries` is append-only: `tx_id, holder, item_key | instance_id,
delta, reason, ref_type, ref_id, created_at`. Every movement writes a debit
  and a credit with the same `tx_id`. Per `tx_id` and item, deltas sum to zero.
- `inventory_stacks` holds current quantities for non-system holders. It must
  equal the ledger sum for that holder and item.
- `item_instances.holder` must equal the single holder whose ledger sum for the
  instance is 1.
- All state changes: one transaction, `FOR UPDATE` row locks in stable order,
  version columns where useful, idempotency keys on mutating requests.
- **Invariant checker** (job every 10 minutes and on demand): no negative
  balances; stacks equal ledger sums; every tx balances; instances have exactly
  one owner; components have a valid provenance chain. A failure records an
  alert and **pauses** the season.

## 9. Season lifecycle

`scheduled → registration → live → ritual → ended → archived` (plus `paused`).
A minutely job advances time-based transitions. **Mini-season** mode sets a
`time_multiplier` for testing with friends.

**Ritual**: a player holding all 7 components starts it at the Altar. The
components and the Altar Gold fee move to `e:ritual:<id>`, a 15-minute public
countdown is broadcast, and on completion the Relic instance is minted, the
season ends, standings freeze, the winner and contributors (anyone who crafted
or held a component that went into the Relic) are recorded, and cosmetics are
awarded (a one-of-one winner cosmetic and contributor badges).
_Stretch goal (not built, marked in code): rival guilds contest the ritual._

**Reset**: all gameplay rows are season-scoped, so a new season starts empty.
Accounts, cosmetics, achievements, friends and the hall of fame persist. The
old season becomes read-only (`archived`) and gets a public recap page.

## 10. Clues, tracker, marketing

- `clues` with `publish_at`; a job publishes due clues, reveals the recipe they
  target, posts to the feed and an optional Discord webhook.
- **Relic tracker**: top players and guilds by distinct components held (of 7),
  updated in real time. Players can opt to appear anonymously.
- **Spectator page** (no login): countdown, tracker, clue feed, event feed.
  Server-injected Open Graph tags. Share images generated server-side for
  milestones (component crafted, ritual started, season won).
- **Recap page**: timeline of milestones, biggest trades, winning guild.

## 11. Frontend pages

Landing, onboarding/role choice, dashboard, world map (regional cards that
change yields), inventory, crafting, market, trades, guild, chat, tracker,
feed (clues + events), hall of fame, profile and cosmetics, settings, admin.
Live updates over a single WebSocket. Mobile-first, accessible, clear empty
and loading states.

## 12. Admin, moderation, anti-abuse

- Admin: create/schedule seasons, view graph + difficulty report, run a
  simulation, pause/resume/end season, announcements, clues and events,
  metrics, audit log, invariant check.
- Moderation: reports queue, mute, ban, trade freeze, ledger lookup.
- Anti-abuse: rate limits on every route, minimum account age for market and
  gifting, multi-account heuristics (shared IP hash or device id) that flag
  accounts for review and block trades/gifts between linked flagged accounts.

## 13. Simulation and tests

Headless simulator (`packages/engine/src/sim`) runs a full season with bots
(specialist trader, hoarder, generalist, guild coordinator) at 20, 50 and 200
players and reports time to Relic, strategy outcomes, role usefulness and Gold
supply. Unit tests for generator constraints, crafting, yields, decay, market
matching. Integration tests for trades, escrow, concurrency, invariants.
Playwright smoke tests for sign up, gather, craft and trade.

## 14. Monetisation (M13, post-traction)

Cosmetics only. A season pass with free and paid cosmetic tracks via Stripe
Checkout. No premium currency touching the economy, no paid random rewards,
prices shown up front. Disabled behind `features.monetisation`.

## 15. Security and operations

zod validation everywhere, double-submit CSRF token, httpOnly Secure SameSite
cookies, rate limiting, parameterised queries (Drizzle), `pnpm audit` in CI,
secrets only in env (validated at boot). Account deletion and data export.
Placeholder ToS and Privacy pages flagged for legal review. pino logs, an
error-tracking hook, metrics endpoint, documented nightly backups.

## 16. Milestones

M0 tooling · M1 auth/seasons/roles · M2 generator · M3 energy/actions/gather ·
M4 inventory/craft/instances · M5 ledger/NPC/market/invariants · M6 trades/gifts ·
M7 guilds/vault/chat/moderation · M8 ritual/season end/hall of fame/reset ·
M9 clues/events/tracker/spectator · M10 simulator · M11 polish · M12 admin +
launch checklist · M13 cosmetics/pass/Stripe. MVP = M0–M8.

## 17. Out of scope

Real-money prizes, cash-outs, tradable premium currency, native apps, voice
chat, UGC beyond chat and profile text, blockchain/tokens.
