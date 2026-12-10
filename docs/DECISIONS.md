# Decisions

Ambiguities resolved during the build. Simplest option within the hard rules.

1. **Pinned majors.** Vite 6, Vitest 3, pg-boss 10, Zod 3, Tailwind 4, Fastify 5, Drizzle 0.45. Newer majors exist; these are proven and well understood.
2. **No Docker in CI/dev sandbox.** `docker-compose.yml` is provided; CI uses a Postgres service container.
3. **Gold is an item** (`gold`) in `inventory_stacks`, so every currency movement uses the same ledger path.
4. **Double-entry ledger with string holders** (`p:`, `g:`, `e:trade:`, `e:order:`, `e:ritual:`, `sys:*`). System holders are infinite sources/sinks with no balance rows.
5. **Intermediates are stacks with a stack-level condition** (weighted average on merge) instead of one row per unit.
6. **Capacity**: action results always deliver (resolution can't fail), even past capacity. While over capacity a player cannot start actions or receive trades, gifts or market buys.
7. **Craft inputs are consumed at enqueue** (moved to `sys:craft`) so they can't be traded mid-craft; failures refund part of them from `sys:craft`.
8. **Market fee rounds down** so tiny trades aren't over-charged.
9. **Rare secondary sources** are a derangement over roles: each role is the "stray find" source for the three rares of exactly one other role.
10. **One craft per action** (no batch crafting) to keep queue and refunds simple.
11. **Trades**: the proposer's items lock at creation; the counterparty's lock and the swap happen in the same transaction on accept.
