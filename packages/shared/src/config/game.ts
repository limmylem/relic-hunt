/**
 * All tunable numbers for The Last Relic. No magic numbers in code: read them
 * from here. Durations are in minutes of *real* time at time multiplier 1;
 * mini-seasons divide durations (and multiply regen) by the season's multiplier.
 */
export const gameConfig = {
  game: {
    /** Working title, shown everywhere. Change freely. */
    title: 'The Last Relic',
    tagline: 'One Relic. Every player. Nobody can make it alone.',
  },

  features: {
    /** Real-money prizes are out of scope. This flag must stay false. */
    realMoneyPrizes: false,
    /** Cosmetic shop + season pass (M13). Off until the game has traction. */
    monetisation: false,
    /** Stretch goal: rival guilds can contest a ritual in progress. Not built. */
    ritualContest: false,
  },

  roles: {
    /** A player may change role once per season. Energy cost of doing so. */
    changeEnergyCost: 80,
    /** How many role changes are allowed per season. */
    maxChangesPerSeason: 1,
  },

  energy: {
    max: 100,
    /** Minutes to regenerate one point of energy. */
    regenMinutesPerPoint: 4,
    /** Energy a brand new player starts with. */
    starting: 100,
    /** Daily login bonus (energy only, never Gold or items). May exceed max up to `overflowCap`. */
    dailyLoginBonus: 20,
    /** Bonus energy (login, invites) may push energy above max, up to this. */
    overflowCap: 160,
    catchUp: {
      /** Bonus energy per day the player joined after the season went live. */
      perDayLate: 60,
      /** Cap on the catch-up bonus. */
      maxBonus: 400,
      /** The bonus decays linearly to zero over this many days after joining. */
      decayDays: 4,
    },
    invites: {
      /** Energy given to both inviter and invitee after the invitee's first action. */
      bonus: 40,
      /** Max invite rewards an inviter can earn per season (anti farm). */
      maxRewardsPerInviter: 10,
    },
  },

  actions: {
    /** Max queued actions behind the active one. */
    queueSize: 3,
    gather: {
      energyCost: 10,
      durationMinutes: 5,
      /** Inclusive min/max yield of the gathered raw. */
      yieldMin: 2,
      yieldMax: 5,
      /** Base chance of finding one rare variant of the gathered raw. */
      rareChance: 0.015,
      /** Miner perk multiplies rare chance. */
      minerRareMultiplier: 1.6,
      /**
       * Chance per gather of a "stray find": one rare whose secondary source is
       * this role (see recipe generator `rareSources`). Keeps rares obtainable
       * by at least two roles.
       */
      strayRareChance: 0.006,
      /** Trader "trade runs" take a little longer but yield a bit more. */
      traderDurationMultiplier: 1.2,
      traderYieldBonus: 1,
    },
    craft: {
      /** Energy and minutes per tier. */
      tier2: { energyCost: 5, durationMinutes: 8 },
      tier3: { energyCost: 20, durationMinutes: 45 },
      /** Base chance a craft fails. */
      failChance: 0.08,
      /** On failure, this fraction of each input (rounded down) is refunded. */
      failRefundFraction: 0.5,
      /** Smith perk: multiplier on craft duration and fail chance. */
      smithDurationMultiplier: 0.7,
      smithFailMultiplier: 0.4,
    },
  },

  recipes: {
    intermediatesPerRole: 3,
    componentCount: 7,
    /** Raw inputs per intermediate recipe (count of distinct raws). */
    intermediateInputs: { min: 2, max: 3 },
    /** Quantity of each raw input. */
    intermediateInputQty: { min: 3, max: 5 },
    /** Intermediate inputs per component (distinct). */
    componentInputs: { min: 2, max: 3 },
    componentInputQty: { min: 1, max: 3 },
    /** Units of the one rare raw each component needs (tuned with the simulator, M10). */
    componentRareQty: { min: 2, max: 3 },
    /**
     * Allowed band for the Relic's total raw cost (sum over the expanded tree,
     * excluding rares). Tuned with the simulator so seasons land near target.
     */
    rawCostBand: { min: 360, max: 560 },
    /** Generator retries before giving up. */
    maxAttempts: 200,
  },

  economy: {
    /** Gold each player starts the season with (faucet). */
    startingGold: 150,
    /** Gold value of one raw baseValue point; used for NPC reference prices. */
    goldPerValuePoint: 2,
    /** Reference value multiplier for crafted goods over the sum of inputs. */
    craftedValueMarkup: 1.25,
    /** Reference value of a rare variant as a multiple of its base raw. */
    rareValueMultiplier: 12,
    market: {
      /** Fee on seller proceeds, burned (removed from the economy). */
      feeRate: 0.05,
      /** Trader perk fee rate. */
      traderFeeRate: 0.025,
      /** Max open orders per player. */
      maxOpenOrders: 20,
      /** Orders expire after this many days. */
      orderExpiryDays: 3,
      /** Min/max limit price in Gold. */
      minPrice: 1,
      maxPrice: 100_000,
      maxQty: 10_000,
      /** Account must be this old (hours) to use the market. */
      minAccountAgeHours: 1,
    },
    npc: {
      /** NPC sells at reference * (1 + spread), buys at reference * (1 - spread). */
      spread: 0.4,
      /** Units the NPC will buy and sell per item per (game) day. */
      dailyVolume: 40,
      /** Price drift per unit of net NPC flow, as a fraction of reference. */
      driftPerUnit: 0.002,
      /** Drift is clamped to this fraction either way. */
      maxDrift: 0.5,
      /** Fraction of drift that decays back toward reference each hourly tick. */
      driftDecayPerHour: 0.02,
      /** NPCs trade raws and intermediates only (never rares or components). */
    },
    sinks: {
      roleChangeGold: 100,
      /** Storage upgrade: +slots for gold, price grows per level. */
      storageUpgradeSlots: 100,
      storageUpgradeBaseGold: 100,
      storageUpgradeGrowth: 1.6,
      /** Gold fee to begin the Altar ritual. */
      altarGold: 500,
      /** Energy cost to begin the Altar ritual. */
      altarEnergy: 60,
    },
    inventory: {
      /** Base capacity in item units (Gold excluded; each instance counts 1). */
      baseCapacity: 300,
    },
    decay: {
      /** Condition lost per (game) day for intermediates and components, in percent points. */
      percentPerDay: 1,
      /** Below this condition an item cannot be used as a crafting input. */
      minUsableCondition: 50,
      /** Repair: Gold per condition point per unit (intermediate) / instance (component). */
      repairGoldPerPoint: { tier2: 0.1, tier3: 2 },
      /** Repair also needs one unit of a raw input per this many points (rounded up). */
      repairPointsPerRaw: 20,
    },
  },

  trades: {
    /** Offers expire after this many hours. */
    expiryHours: 48,
    maxOpenOffersPerPlayer: 10,
    maxLinesPerSide: 10,
    minAccountAgeHours: 1,
  },

  gifting: {
    /** Accounts younger than this (hours) cannot gift at all. */
    minAccountAgeHours: 24,
    /** Accounts younger than `newAccountDays` have a lower daily gift cap. */
    newAccountDays: 7,
    dailyUnitCapNew: 20,
    dailyUnitCap: 200,
    dailyGoldCapNew: 50,
    dailyGoldCap: 1000,
  },

  guilds: {
    maxMembers: 12,
    createGold: 100,
    nameMinLength: 3,
    nameMaxLength: 24,
    /** Members (non officers) may withdraw at most this many units per day. */
    memberDailyWithdrawUnits: 20,
    inviteExpiryHours: 72,
  },

  chat: {
    maxLength: 280,
    /** Messages per window per user. */
    rateLimit: { max: 5, windowSeconds: 10 },
    historySize: 100,
    /** Reports before a message is auto-hidden pending review. */
    autoHideReports: 3,
  },

  season: {
    /** Target and acceptable band for real-time season length (days, multiplier 1). */
    targetDays: 10,
    targetBandDays: { min: 6, max: 16 },
    /** Hours of registration before a scheduled season goes live. */
    registrationHours: 24,
    /** Ritual countdown in minutes (game time). */
    ritualMinutes: 15,
    /** Default time multiplier for mini-seasons. */
    miniSeasonMultiplier: 24,
    /** Gap before the next season auto-schedules after one ends (hours). */
    nextSeasonGapHours: 24,
  },

  clues: {
    /** Auto clues: one every N game hours, revealing one random hidden recipe. */
    autoEveryHours: 18,
    /** Explorers can request a hint (cost in energy), once per hours below. */
    explorerHintEnergy: 25,
    explorerHintCooldownHours: 12,
  },

  events: {
    /** Random world event chance per hourly tick. */
    randomChancePerHour: 0.04,
    durationHours: { min: 3, max: 8 },
    /** Explorers see upcoming events this many minutes before they start. */
    explorerEarlyMinutes: 60,
    yieldBoost: 1.5,
    rareRushMultiplier: 2.5,
    demandSurgeNpcMultiplier: 1.6,
  },

  antiStall: {
    /** After each of these season days (game time), apply the next boost tier. */
    dayThresholds: [5, 8, 11, 14],
    /** Per-tier cumulative yield and rare multipliers. */
    yieldMultiplierPerTier: 0.15,
    rareMultiplierPerTier: 0.35,
    /** Extra auto clues released at each threshold. */
    cluesPerTier: 2,
  },

  antiAbuse: {
    /** Signals (ip hash, device id) shared by this many accounts flags them. */
    sharedSignalThreshold: 2,
    /** Block trades and gifts between accounts that share a flagged signal. */
    blockLinkedTrades: true,
  },

  rateLimits: {
    /** Global per-IP rate limit for the API. */
    globalPerMinute: 300,
    /** Stricter limits for auth endpoints. */
    authPerMinute: 10,
    /** Mutating game actions per user per minute. */
    actionsPerMinute: 60,
  },

  tracker: {
    /** How many contenders the public tracker shows. */
    topN: 10,
  },

  ws: {
    heartbeatSeconds: 25,
  },

  sessions: {
    ttlDays: 30,
    magicLinkTtlMinutes: 15,
  },
};

export type GameConfig = typeof gameConfig;
