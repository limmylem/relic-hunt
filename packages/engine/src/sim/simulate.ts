/**
 * Headless balancing simulator. Runs a whole season at accelerated time with
 * bot players using different strategies, using the same pure rules as the
 * server (recipe generator, gather and craft resolution, NPC pricing).
 *
 * Simplifications (documented in docs/DECISIONS.md): the player market and
 * direct trades are modelled as one central exchange with posted prices;
 * condition decay is ignored; guild members share one inventory (a perfect
 * vault).
 */
import type { GameConfig, Recipe, Role, SeasonDefinition } from '@relic/shared';
import { RAW_RESOURCES, ROLES } from '@relic/shared';
import { canGather, craftPlan, gatherPlan, resolveCraft, resolveGather } from '../actions';
import { marketFee, npcQuote, applyNpcFlow } from '../market';
import { generateSeason } from '../recipes/generate';
import { indexSeason } from '../recipes/graph';
import { createRng, type Rng } from '../rng';

export type Strategy = 'guild' | 'trader' | 'generalist' | 'hoarder';
export const STRATEGIES: Strategy[] = ['guild', 'trader', 'generalist', 'hoarder'];

export interface SimOptions {
  seed: string;
  players: number;
  maxDays: number;
  /** Fraction of players per strategy (normalised). */
  mix?: Partial<Record<Strategy, number>>;
  /** Minutes per simulation tick. */
  tickMinutes?: number;
}

interface Team {
  id: number;
  strategy: Strategy;
  roles: Role[];
  inv: Map<string, number>;
  gold: number;
  components: number;
}

interface Bot {
  id: number;
  role: Role;
  team: Team;
  energy: number;
  busyUntil: number;
  /** Minutes of the day the bot checks in. */
  checkins: number[];
  pending: { at: number; deltas: { item: string; qty: number }[] }[];
  queued: number;
  spentEnergy: number;
}

export interface SimResult {
  seed: string;
  players: number;
  finished: boolean;
  daysToRelic: number | null;
  winner: { strategy: Strategy; role: Role; teamSize: number } | null;
  componentsCraftedByRole: Record<Role, number>;
  rawGatheredByRole: Record<Role, number>;
  rawSoldByRole: Record<Role, number>;
  progressByStrategy: Record<Strategy, { teams: number; avgComponents: number; best: number }>;
  goldSupplyStart: number;
  goldSupplyEnd: number;
  goldBurned: number;
  /** Gold spent buying from NPCs (removed from the economy). */
  goldSunk: number;
  energyUtilisation: number;
  difficulty: SeasonDefinition['difficulty'];
  series: { day: number; goldSupply: number; bestComponents: number }[];
}

const zeroRoles = () => Object.fromEntries(ROLES.map((r) => [r, 0])) as Record<Role, number>;

function assignStrategies(n: number, mix: Partial<Record<Strategy, number>>, rng: Rng): Strategy[] {
  const total = STRATEGIES.reduce((s, k) => s + (mix[k] ?? 0), 0) || 1;
  const out: Strategy[] = [];
  for (const k of STRATEGIES)
    for (let i = 0; i < Math.round(((mix[k] ?? 0) / total) * n); i++) out.push(k);
  while (out.length < n) out.push('generalist');
  return rng.shuffle(out.slice(0, n));
}

export function simulateSeason(opts: SimOptions, config: GameConfig): SimResult {
  const def = generateSeason(opts.seed, config);
  const idx = indexSeason(def);
  const rng = createRng(`${opts.seed}:sim`);
  const tick = opts.tickMinutes ?? 5;
  const mix = opts.mix ?? { guild: 0.4, trader: 0.2, generalist: 0.2, hoarder: 0.2 };

  // ---------------------------------------------------------------- setup
  const strategies = assignStrategies(opts.players, mix, rng);
  const teams: Team[] = [];
  const bots: Bot[] = [];
  const newTeam = (strategy: Strategy): Team => {
    const t: Team = {
      id: teams.length,
      strategy,
      roles: [],
      inv: new Map(),
      gold: 0,
      components: 0,
    };
    teams.push(t);
    return t;
  };
  let guildTeam: Team | null = null;
  let roleCursor = 0;
  for (let i = 0; i < opts.players; i++) {
    const strategy = strategies[i]!;
    const role = ROLES[roleCursor++ % ROLES.length]!;
    let team: Team;
    if (strategy === 'guild') {
      // Guild coordinators form guilds of 4, one per role where possible.
      if (!guildTeam || guildTeam.roles.length >= 4) {
        guildTeam = newTeam('guild');
      }
      team = guildTeam;
    } else team = newTeam(strategy);
    const guildRole = strategy === 'guild' ? ROLES[team.roles.length % ROLES.length]! : role;
    team.roles.push(guildRole);
    team.gold += config.economy.startingGold;
    const checkinsPerDay = rng.int(3, 8);
    const first = rng.int(0, 1439);
    bots.push({
      id: i,
      role: guildRole,
      team,
      energy: config.energy.starting,
      busyUntil: 0,
      checkins: Array.from(
        { length: checkinsPerDay },
        (_, k) => (first + Math.floor((k * 1440) / checkinsPerDay)) % 1440,
      ),
      pending: [],
      queued: 0,
      spentEnergy: 0,
    });
  }

  // ---------------------------------------------------------------- exchange
  const stock = new Map<string, number>(); // items listed by players
  const demand = new Map<string, number>();
  const drift = new Map<string, number>();
  const npcVolume = new Map<string, number>();
  let goldBurned = 0;
  let goldSunk = 0;
  const goldSupply = () => teams.reduce((s, t) => s + t.gold, 0);
  const goldStart = goldSupply();
  const priceOf = (item: string) =>
    Math.max(1, Math.round(idx.items.get(item)!.refValue * (1 + (drift.get(item) ?? 0))));
  const npcTrades = (item: string) => {
    const it = idx.items.get(item)!;
    return (it.tier === 1 && !it.rare) || it.tier === 2;
  };
  const stats = {
    components: zeroRoles(),
    gathered: zeroRoles(),
    sold: zeroRoles(),
  };

  const have = (t: Team, item: string) => t.inv.get(item) ?? 0;
  const add = (t: Team, item: string, q: number) => t.inv.set(item, have(t, item) + q);

  function sell(bot: Bot, item: string, qty: number) {
    const t = bot.team;
    if (qty <= 0 || have(t, item) < qty) return;
    const wanted = demand.get(item) ?? 0;
    let toMarket = qty;
    // Unwanted raws/intermediates go to the NPC (faucet) if it has volume left.
    if (wanted <= 0 && npcTrades(item)) {
      const left = config.economy.npc.dailyVolume - (npcVolume.get(item) ?? 0);
      const n = Math.min(qty, Math.max(0, left));
      if (n > 0) {
        const q = npcQuote(idx.items.get(item)!.refValue, drift.get(item) ?? 0, 1, config);
        t.gold += q.buyPrice * n;
        npcVolume.set(item, (npcVolume.get(item) ?? 0) + n);
        drift.set(item, applyNpcFlow(drift.get(item) ?? 0, n, true, config));
        toMarket -= n;
      }
    }
    if (toMarket > 0) {
      // Listed on the exchange; the seller is paid (minus the burned fee) when it sells.
      stock.set(item, (stock.get(item) ?? 0) + toMarket);
      pendingSales.set(item, [
        ...(pendingSales.get(item) ?? []),
        { team: t, qty: toMarket, role: bot.role },
      ]);
    }
    if (idx.items.get(item)!.tier === 1 && !idx.items.get(item)!.rare) stats.sold[bot.role] += qty;
    add(t, item, -qty);
  }
  const pendingSales = new Map<string, { team: Team; qty: number; role: Role }[]>();

  function buy(t: Team, item: string, qty: number): boolean {
    const price = priceOf(item);
    const inStock = stock.get(item) ?? 0;
    if (inStock >= qty && t.gold >= price * qty) {
      t.gold -= price * qty;
      stock.set(item, inStock - qty);
      // Pay sellers FIFO, burning the fee.
      let left = qty;
      const queue = pendingSales.get(item) ?? [];
      while (left > 0 && queue.length > 0) {
        const s = queue[0]!;
        const n = Math.min(left, s.qty);
        const gross = n * price;
        const fee = marketFee(
          gross,
          s.role === 'trader' ? config.economy.market.traderFeeRate : config.economy.market.feeRate,
        );
        s.team.gold += gross - fee;
        goldBurned += fee;
        s.qty -= n;
        left -= n;
        if (s.qty === 0) queue.shift();
      }
      add(t, item, qty);
      drift.set(item, applyNpcFlow(drift.get(item) ?? 0, qty, false, config));
      return true;
    }
    // NPC sells base raws (sink) within daily volume.
    if (npcTrades(item) && idx.items.get(item)!.tier === 1) {
      const q = npcQuote(idx.items.get(item)!.refValue, drift.get(item) ?? 0, 1, config);
      const left = config.economy.npc.dailyVolume - (npcVolume.get(item) ?? 0);
      if (left >= qty && t.gold >= q.sellPrice * qty) {
        t.gold -= q.sellPrice * qty;
        goldSunk += q.sellPrice * qty;
        npcVolume.set(item, (npcVolume.get(item) ?? 0) + qty);
        add(t, item, qty);
        return true;
      }
    }
    demand.set(item, (demand.get(item) ?? 0) + qty);
    return false;
  }

  // ---------------------------------------------------------------- planning
  type Step =
    | { kind: 'gather'; raw: string }
    | { kind: 'craft'; recipe: Recipe }
    | { kind: 'buy'; item: string; qty: number }
    | null;

  /** First step this bot can take toward `item` x qty for its team, reserving stock in `avail`. */
  function plan(bot: Bot, item: string, qty: number, avail: Map<string, number>): Step {
    const got = Math.min(avail.get(item) ?? 0, qty);
    avail.set(item, (avail.get(item) ?? 0) - got);
    const rem = qty - got;
    if (rem <= 0) return null;
    const t = bot.team;
    const recipe = idx.recipes.get(item);
    const it = idx.items.get(item)!;
    if (recipe) {
      const teamCan = recipe.role !== null && t.roles.includes(recipe.role);
      if (!teamCan) return { kind: 'buy', item, qty: rem };
      let blocked = false;
      for (const input of recipe.inputs) {
        // An input is ready only if enough of it is already in stock.
        if ((avail.get(input.item) ?? 0) < input.qty * rem) blocked = true;
        const s = plan(bot, input.item, input.qty * rem, avail);
        if (s) return s;
      }
      if (!blocked && recipe.role === bot.role) return { kind: 'craft', recipe };
      return null; // a teammate's job
    }
    if (it.rare) {
      const base = item.replace(/__rare$/, '');
      if (canGather(bot.role, base)) return { kind: 'gather', raw: base };
      const sources = def.rareSources[item] ?? [];
      if (sources.includes(bot.role)) return { kind: 'gather', raw: myRaws(bot.role)[0]! };
      if (sources.some((r) => t.roles.includes(r))) return null;
      return { kind: 'buy', item, qty: rem };
    }
    if (canGather(bot.role, item)) return { kind: 'gather', raw: item };
    if (t.roles.includes(it.role!)) return null;
    return { kind: 'buy', item, qty: rem };
  }
  const myRaws = (role: Role) => RAW_RESOURCES.filter((r) => r.role === role).map((r) => r.key);

  /** Total expanded requirement of the components the team still lacks. */
  function teamNeeds(t: Team): Map<string, number> {
    const need = new Map<string, number>();
    const walk = (k: string, q: number) => {
      need.set(k, (need.get(k) ?? 0) + q);
      for (const i of idx.recipes.get(k)?.inputs ?? []) walk(i.item, i.qty * q);
    };
    for (const c of def.relic.components) if (have(t, c) === 0) walk(c, 1);
    for (const c of def.relic.components) if (have(t, c) > 0) need.set(c, 1);
    return need;
  }

  /** Share of actions spent producing for market demand, by strategy. */
  const MARKET_EFFORT: Record<Strategy, number> = {
    guild: 0.1,
    trader: 0.6,
    generalist: 0.3,
    hoarder: 0,
  };

  function produceForMarket(bot: Bot): Step {
    const wanted = [...demand.entries()]
      .filter(
        ([k, v]) => v > 0 && (canGather(bot.role, k) || idx.recipes.get(k)?.role === bot.role),
      )
      .sort((a, b) => b[1] * priceOf(b[0]) - a[1] * priceOf(a[0]));
    const needs = teamNeeds(bot.team);
    const spareStock = new Map(
      [...bot.team.inv].map(([k, q]) => [k, Math.max(0, q - (needs.get(k) ?? 0))]),
    );
    for (const [k] of wanted) {
      const s = plan(bot, k, 1, new Map(spareStock));
      if (s && s.kind !== 'buy') return s;
      const spare = spareStock.get(k) ?? 0;
      if (!s && spare > 0) sell(bot, k, Math.min(spare, demand.get(k) ?? 1));
    }
    return null;
  }

  function chooseStep(bot: Bot): Step {
    if (rng.chance(MARKET_EFFORT[bot.team.strategy])) {
      const s = produceForMarket(bot);
      if (s) return s;
    }
    const avail = new Map(bot.team.inv);
    const order = createRng(`${opts.seed}:${bot.id}`).shuffle(def.relic.components);
    for (const c of order) {
      const s = plan(bot, c, 1, avail);
      if (s) return s;
    }
    // Nothing to do for our own Relic: produce what the world wants (not hoarders).
    if (bot.team.strategy !== 'hoarder') {
      const s = produceForMarket(bot);
      if (s) return s;
    }
    return { kind: 'gather', raw: rng.pick(myRaws(bot.role)) };
  }

  // ---------------------------------------------------------------- loop
  const stallTier = (day: number) => config.antiStall.dayThresholds.filter((d) => day >= d).length;
  const series: SimResult['series'] = [];
  let winner: SimResult['winner'] = null;
  let finishedAt: number | null = null;
  const regenPerTick = tick / config.energy.regenMinutesPerPoint;
  const totalTicks = (opts.maxDays * 1440) / tick;

  for (let n = 0; n < totalTicks && finishedAt === null; n++) {
    const now = n * tick;
    const day = now / 1440;
    const tier = stallTier(day);
    const modifiers = {
      yieldMultiplier: 1 + tier * config.antiStall.yieldMultiplierPerTier,
      rareMultiplier: 1 + tier * config.antiStall.rareMultiplierPerTier,
    };
    if (now % 1440 === 0) {
      npcVolume.clear();
      for (const [k, v] of demand) demand.set(k, Math.floor(v * 0.5));
    }

    for (const bot of bots) {
      bot.energy = Math.min(config.energy.max, bot.energy + regenPerTick);
      // Deliver finished actions.
      while (bot.pending.length > 0 && bot.pending[0]!.at <= now) {
        const done = bot.pending.shift()!;
        for (const d of done.deltas) add(bot.team, d.item, d.qty);
        bot.queued--;
      }
      const online = bot.checkins.some((c) => now % 1440 >= c && now % 1440 < c + 15);
      if (!online) continue;

      // Sell surplus (anything the team does not need), except hoarders.
      if (bot.team.strategy !== 'hoarder' && now % 60 === 0) {
        const need = teamNeeds(bot.team);
        for (const [k, q] of bot.team.inv) {
          if (q <= 0 || idx.items.get(k)!.tier === 4) continue;
          const surplus = q - (need.get(k) ?? 0) * (bot.team.strategy === 'trader' ? 1 : 2);
          if (
            surplus > 0 &&
            (idx.items.get(k)!.tier !== 3 ||
              have(bot.team, k) > 1 ||
              !def.relic.components.includes(k))
          )
            sell(bot, k, surplus);
        }
      }

      while (bot.queued < 1 + config.actions.queueSize) {
        const step = chooseStep(bot);
        if (!step) break;
        if (step.kind === 'buy') {
          if (!buy(bot.team, step.item, step.qty)) {
            // Can't buy yet: do something productive instead.
            const alt: Step = { kind: 'gather', raw: rng.pick(myRaws(bot.role)) };
            if (!queueAction(bot, alt, now, modifiers)) break;
          }
          continue;
        }
        if (!queueAction(bot, step, now, modifiers)) break;
      }
    }

    // Win check: a team holding all 7 components starts the ritual.
    for (const t of teams) {
      t.components = def.relic.components.filter((c) => have(t, c) > 0).length;
      if (finishedAt === null && t.components === def.relic.components.length) {
        finishedAt = now + config.season.ritualMinutes;
        const holder = bots.find((b) => b.team === t)!;
        winner = { strategy: t.strategy, role: holder.role, teamSize: t.roles.length };
      }
    }
    if (now % 360 === 0)
      series.push({
        day: Math.round(day * 100) / 100,
        goldSupply: goldSupply(),
        bestComponents: Math.max(...teams.map((t) => t.components)),
      });
  }

  function queueAction(
    bot: Bot,
    step: Exclude<Step, null | { kind: 'buy' }>,
    now: number,
    modifiers: { yieldMultiplier: number; rareMultiplier: number },
  ): boolean {
    const p =
      step.kind === 'gather'
        ? gatherPlan(bot.role, config)
        : craftPlan(step.recipe, bot.role, config);
    if (bot.energy < p.energyCost) return false;
    const start = Math.max(now, bot.busyUntil);
    const end = start + p.durationMinutes;
    const arng = createRng(`${opts.seed}:a:${bot.id}:${now}:${bot.queued}`);
    let deltas: { item: string; qty: number }[];
    if (step.kind === 'gather') {
      deltas = resolveGather(
        arng,
        {
          role: bot.role,
          raw: step.raw,
          region: 'crossroads',
          rareSources: def.rareSources,
          modifiers,
        },
        config,
      );
      for (const d of deltas) if (!idx.items.get(d.item)!.rare) stats.gathered[bot.role] += d.qty;
    } else {
      for (const i of step.recipe.inputs) {
        if (have(bot.team, i.item) < i.qty) return false;
      }
      for (const i of step.recipe.inputs) add(bot.team, i.item, -i.qty);
      const res = resolveCraft(arng, step.recipe, bot.role, config);
      deltas = res.success ? [{ item: step.recipe.output, qty: 1 }] : res.refunds;
      if (res.success && step.recipe.tier === 3) stats.components[bot.role]++;
    }
    bot.energy -= p.energyCost;
    bot.spentEnergy += p.energyCost;
    bot.busyUntil = end;
    bot.pending.push({ at: end, deltas });
    bot.queued++;
    return true;
  }

  const progressByStrategy = Object.fromEntries(
    STRATEGIES.map((s) => {
      const ts = teams.filter((t) => t.strategy === s);
      return [
        s,
        {
          teams: ts.length,
          avgComponents: ts.length
            ? Math.round((ts.reduce((a, t) => a + t.components, 0) / ts.length) * 100) / 100
            : 0,
          best: Math.max(0, ...ts.map((t) => t.components)),
        },
      ];
    }),
  ) as SimResult['progressByStrategy'];
  const days = finishedAt === null ? opts.maxDays : finishedAt / 1440;
  const maxEnergy =
    opts.players * (config.energy.starting + (days * 1440) / config.energy.regenMinutesPerPoint);

  return {
    seed: opts.seed,
    players: opts.players,
    finished: finishedAt !== null,
    daysToRelic: finishedAt === null ? null : Math.round((finishedAt / 1440) * 100) / 100,
    winner,
    componentsCraftedByRole: stats.components,
    rawGatheredByRole: stats.gathered,
    rawSoldByRole: stats.sold,
    progressByStrategy,
    goldSupplyStart: goldStart,
    goldSupplyEnd: goldSupply(),
    goldBurned,
    goldSunk,
    energyUtilisation:
      Math.round((bots.reduce((s, b) => s + b.spentEnergy, 0) / maxEnergy) * 100) / 100,
    difficulty: def.difficulty,
    series,
  };
}
