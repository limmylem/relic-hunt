# Decisions

Ambiguities resolved during the build. Simplest option within the hard rules.

1. **Pinned majors.** Vite 6, Vitest 3, pg-boss 10, Zod 3, Tailwind 4, Fastify 5, Drizzle 0.45. Newer majors exist; these are proven and well understood.
2. **No Docker daemon in the build sandbox.** `docker-compose.yml` and the `Dockerfile` are provided; the image is built in CI (`docker` job). Its steps were verified individually (bundle + `pnpm deploy` + boot with `WEB_DIST`).
3. **Gold is an item** (`gold`) in `inventory_stacks`, so every currency movement uses the same ledger path.
4. **Double-entry ledger with string holders** (`p:`, `g:`, `e:trade:`, `e:order:`, `e:ritual:`, `sys:*`). System holders are infinite sources/sinks with no balance rows.
5. **Intermediates are stacks with a stack-level condition** (weighted average on merge) instead of one row per unit.
6. **Capacity**: action results always deliver (resolution can't fail), even past capacity. While over capacity a player cannot start actions or receive trades, gifts or market buys.
7. **Craft inputs are consumed at enqueue** (moved to `sys:craft`) so they can't be traded mid-craft; failures refund part of them from `sys:craft`.
8. **Market fee rounds down** so tiny trades aren't over-charged.
9. **Rare secondary sources** are a derangement over roles: each role is the "stray find" source for the three rares of exactly one other role.
10. **One craft per action** (no batch crafting) to keep queue and refunds simple.
11. **Trades**: the proposer's items lock at creation; the counterparty's lock and the swap happen in the same transaction on accept.
12. **Simulator simplifications.** The balancing simulator uses one central exchange instead of a full order book, ignores decay, repair, storage and altar sinks, and lets guild teams share one inventory. It is for relative comparisons (strategy, player count, tunables), not absolute day counts.
13. **Market is for stackable items only.** Unique components (and the Relic) move through direct trade offers, gifts or the guild vault, so their provenance stays a readable chain of named players.
14. **The winner also gets the contributor badge**, so "everyone who contributed" includes the winner without a special case.
15. **Ended seasons are archived when the next season goes live**, so the spectator page keeps showing the result until then.
16. **Tuning after simulation** (see `docs/MILESTONES.md`, M10): rare chance 1.5%, stray rare chance 0.6%, intermediate input qty 3–5, component rare qty 2–3, raw cost band 360–560, NPC spread 0.4, NPC daily volume 40, rare value ×12.
17. **Guilds dominate by design.** In simulation guilds win every run; solo strategies barely progress. We accept this as the intended forced interdependence rather than over-fitting the simulator. Solo players still matter as suppliers on the market. Revisit with real data.
18. **Shared IP or device flags accounts and blocks trades between them** until an admin unflags one. Known false-positive risk for households, schools and mobile carrier NAT. Admins see flagged users in the console; consider a softer rule (e.g. block only Gold/component transfers) once real data exists.
19. **E2E server relaxes three gates** (account age for market and trades, linked-account block) in its own process only, because both test browsers are seconds-old accounts on 127.0.0.1. Server integration tests cover the real gates.
20. **Crafting in the e2e smoke test is a page check only.** Every tier-2 recipe needs raws from at least two roles, so a full browser craft needs a long setup; the craft flow (enqueue, consume, resolve, fail refund) is covered by server integration tests.
21. **Admin-created world events** roll from the seeded RNG keyed by season seed and creation time, like every other server roll.
