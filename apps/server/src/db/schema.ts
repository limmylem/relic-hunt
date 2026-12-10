/**
 * Database schema. Gameplay tables are scoped by season_id so a new season
 * starts empty while accounts, cosmetics and the hall of fame persist.
 * Never write inventory_stacks or item_instances.holder outside src/ledger.
 */
import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { DifficultyReport, SeasonDefinition } from '@relic/shared';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => ts('created_at').notNull().defaultNow();
const pk = () => uuid('id').primaryKey().defaultRandom();

// ---------------------------------------------------------------- accounts

export const users = pgTable(
  'users',
  {
    id: pk(),
    email: text('email').unique(),
    discordId: text('discord_id').unique(),
    displayName: text('display_name').notNull(),
    bio: text('bio').notNull().default(''),
    isAdmin: boolean('is_admin').notNull().default(false),
    bannedAt: ts('banned_at'),
    mutedUntil: ts('muted_until'),
    tradeFrozen: boolean('trade_frozen').notNull().default(false),
    flagged: boolean('flagged').notNull().default(false),
    flagReason: text('flag_reason'),
    anonymousOnTracker: boolean('anonymous_on_tracker').notNull().default(false),
    deletedAt: ts('deleted_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('users_name_uniq').on(sql`lower(${t.displayName})`)],
);

export const sessions = pgTable(
  'sessions',
  {
    /** sha256 of the cookie token; the raw token is never stored. */
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    csrfToken: text('csrf_token').notNull(),
    createdAt: createdAt(),
    expiresAt: ts('expires_at').notNull(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const magicLinks = pgTable('magic_links', {
  tokenHash: text('token_hash').primaryKey(),
  email: text('email').notNull(),
  inviteCode: text('invite_code'),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  createdAt: createdAt(),
});

/** Hashed IP / device signals for multi-account heuristics. */
export const userSignals = pgTable(
  'user_signals',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(), // 'ip' | 'device'
    valueHash: text('value_hash').notNull(),
    firstSeen: createdAt(),
    lastSeen: ts('last_seen').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('user_signals_uniq').on(t.userId, t.kind, t.valueHash),
    index('user_signals_value_idx').on(t.kind, t.valueHash),
  ],
);

export const friendships = pgTable(
  'friendships',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    friendUserId: uuid('friend_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.friendUserId] })],
);

export const achievements = pgTable(
  'achievements',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    seasonId: uuid('season_id'),
    achievedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

// ---------------------------------------------------------------- seasons

export const seasons = pgTable('seasons', {
  id: pk(),
  number: integer('number').notNull().unique(),
  name: text('name').notNull(),
  /** Secret: never sent to clients. Drives the recipe graph and all action RNG. */
  seed: text('seed').notNull(),
  status: text('status').notNull().default('scheduled'),
  timeMultiplier: doublePrecision('time_multiplier').notNull().default(1),
  isMini: boolean('is_mini').notNull().default(false),
  registrationAt: ts('registration_at').notNull(),
  startsAt: ts('starts_at').notNull(),
  liveAt: ts('live_at'),
  endedAt: ts('ended_at'),
  definition: jsonb('definition').$type<SeasonDefinition>().notNull(),
  difficulty: jsonb('difficulty').$type<DifficultyReport>().notNull(),
  pausedReason: text('paused_reason'),
  statusBeforePause: text('status_before_pause'),
  antiStallTier: integer('anti_stall_tier').notNull().default(0),
  lastAutoClueAt: ts('last_auto_clue_at'),
  lastEventRollAt: ts('last_event_roll_at'),
  createdAt: createdAt(),
});

export const players = pgTable(
  'players',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => seasons.id),
    role: text('role').notNull(),
    roleChanges: integer('role_changes').notNull().default(0),
    region: text('region').notNull().default('crossroads'),
    energy: doublePrecision('energy').notNull(),
    energyUpdatedAt: ts('energy_updated_at').notNull(),
    bonusGranted: integer('bonus_granted').notNull().default(0),
    bonusSpent: integer('bonus_spent').notNull().default(0),
    joinedAt: createdAt(),
    capacity: integer('capacity').notNull(),
    storageLevel: integer('storage_level').notNull().default(0),
    lastLoginBonusAt: ts('last_login_bonus_at'),
    lastHintAt: ts('last_hint_at'),
    guildId: uuid('guild_id'),
    inviteCode: text('invite_code').notNull().unique(),
    invitedByPlayerId: uuid('invited_by_player_id'),
    inviteRewarded: boolean('invite_rewarded').notNull().default(false),
    inviteRewardsGiven: integer('invite_rewards_given').notNull().default(0),
    actionsCompleted: integer('actions_completed').notNull().default(0),
    version: integer('version').notNull().default(0),
  },
  (t) => [
    uniqueIndex('players_user_season_uniq').on(t.userId, t.seasonId),
    index('players_season_idx').on(t.seasonId),
  ],
);

/** Per-season item catalogue (mirrors definition.items for SQL joins). */
export const itemTypes = pgTable(
  'item_types',
  {
    seasonId: uuid('season_id')
      .notNull()
      .references(() => seasons.id),
    key: text('key').notNull(),
    name: text('name').notNull(),
    tier: integer('tier').notNull(),
    role: text('role'),
    rare: boolean('rare').notNull(),
    stackable: boolean('stackable').notNull(),
    refValue: integer('ref_value').notNull(),
    decays: boolean('decays').notNull(),
  },
  (t) => [primaryKey({ columns: [t.seasonId, t.key] })],
);

export const recipes = pgTable(
  'recipes',
  {
    seasonId: uuid('season_id')
      .notNull()
      .references(() => seasons.id),
    output: text('output').notNull(),
    role: text('role'),
    tier: integer('tier').notNull(),
    inputs: jsonb('inputs').$type<{ item: string; qty: number }[]>().notNull(),
    energyCost: integer('energy_cost').notNull(),
    durationMinutes: integer('duration_minutes').notNull(),
    /** Set when a clue reveals the recipe to everyone. */
    revealedAt: ts('revealed_at'),
  },
  (t) => [primaryKey({ columns: [t.seasonId, t.output] })],
);

// ---------------------------------------------------------------- inventory + ledger

export const inventoryStacks = pgTable(
  'inventory_stacks',
  {
    id: pk(),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => seasons.id),
    holder: text('holder').notNull(),
    itemKey: text('item_key').notNull(),
    qty: integer('qty').notNull().default(0),
    /** Stack-level condition for decaying intermediates (weighted average on merge). */
    condition: doublePrecision('condition').notNull().default(100),
    conditionUpdatedAt: ts('condition_updated_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stacks_holder_item_uniq').on(t.seasonId, t.holder, t.itemKey),
    check('stacks_qty_nonneg', sql`${t.qty} >= 0`),
  ],
);

export interface ProvenanceStep {
  holder: string;
  at: string;
  reason: string;
}

export const itemInstances = pgTable(
  'item_instances',
  {
    id: pk(),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => seasons.id),
    itemKey: text('item_key').notNull(),
    holder: text('holder').notNull(),
    condition: doublePrecision('condition').notNull().default(100),
    conditionUpdatedAt: ts('condition_updated_at').notNull().defaultNow(),
    craftedByPlayerId: uuid('crafted_by_player_id'),
    craftedAt: createdAt(),
    provenance: jsonb('provenance').$type<ProvenanceStep[]>().notNull().default([]),
    version: integer('version').notNull().default(0),
  },
  (t) => [index('instances_holder_idx').on(t.seasonId, t.holder)],
);

/** Append-only double-entry ledger. Never update or delete rows. */
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    seasonId: uuid('season_id').notNull(),
    txId: uuid('tx_id').notNull(),
    holder: text('holder').notNull(),
    itemKey: text('item_key').notNull(),
    instanceId: uuid('instance_id'),
    delta: integer('delta').notNull(),
    reason: text('reason').notNull(),
    refType: text('ref_type'),
    refId: text('ref_id'),
    createdAt: createdAt(),
  },
  (t) => [
    index('ledger_holder_idx').on(t.seasonId, t.holder, t.itemKey),
    index('ledger_tx_idx').on(t.txId),
    index('ledger_instance_idx').on(t.instanceId),
    index('ledger_reason_idx').on(t.seasonId, t.reason, t.createdAt),
  ],
);

// ---------------------------------------------------------------- actions

export const actionQueue = pgTable(
  'action_queue',
  {
    id: pk(),
    seasonId: uuid('season_id').notNull(),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id),
    kind: text('kind').notNull(),
    status: text('status').notNull(),
    params: jsonb('params').$type<Record<string, unknown>>().notNull(),
    energyCost: integer('energy_cost').notNull(),
    durationMs: integer('duration_ms').notNull(),
    startsAt: ts('starts_at'),
    endsAt: ts('ends_at'),
    result: jsonb('result').$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    resolvedAt: ts('resolved_at'),
  },
  (t) => [
    index('actions_player_idx').on(t.playerId, t.status),
    index('actions_due_idx').on(t.status, t.endsAt),
  ],
);

// ---------------------------------------------------------------- market

export const marketOrders = pgTable(
  'market_orders',
  {
    id: pk(),
    seasonId: uuid('season_id').notNull(),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id),
    itemKey: text('item_key').notNull(),
    side: text('side').notNull(),
    price: integer('price').notNull(),
    qty: integer('qty').notNull(),
    remaining: integer('remaining').notNull(),
    status: text('status').notNull().default('open'),
    createdAt: createdAt(),
    expiresAt: ts('expires_at').notNull(),
  },
  (t) => [
    index('orders_book_idx').on(t.seasonId, t.itemKey, t.side, t.status),
    index('orders_player_idx').on(t.playerId, t.status),
  ],
);

export const marketFills = pgTable(
  'market_fills',
  {
    id: pk(),
    seasonId: uuid('season_id').notNull(),
    itemKey: text('item_key').notNull(),
    price: integer('price').notNull(),
    qty: integer('qty').notNull(),
    buyerPlayerId: uuid('buyer_player_id'),
    sellerPlayerId: uuid('seller_player_id'),
    npc: boolean('npc').notNull().default(false),
    fee: integer('fee').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('fills_item_idx').on(t.seasonId, t.itemKey, t.createdAt)],
);

export const npcState = pgTable(
  'npc_state',
  {
    seasonId: uuid('season_id').notNull(),
    itemKey: text('item_key').notNull(),
    drift: doublePrecision('drift').notNull().default(0),
    /** Game-day index the volume counters belong to. */
    dayIndex: integer('day_index').notNull().default(0),
    boughtToday: integer('bought_today').notNull().default(0),
    soldToday: integer('sold_today').notNull().default(0),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.seasonId, t.itemKey] })],
);

// ---------------------------------------------------------------- trades + gifts

export const trades = pgTable(
  'trades',
  {
    id: pk(),
    seasonId: uuid('season_id').notNull(),
    fromPlayerId: uuid('from_player_id')
      .notNull()
      .references(() => players.id),
    toPlayerId: uuid('to_player_id')
      .notNull()
      .references(() => players.id),
    status: text('status').notNull().default('open'),
    message: text('message').notNull().default(''),
    createdAt: createdAt(),
    expiresAt: ts('expires_at').notNull(),
    closedAt: ts('closed_at'),
    version: integer('version').notNull().default(0),
  },
  (t) => [
    index('trades_from_idx').on(t.fromPlayerId, t.status),
    index('trades_to_idx').on(t.toPlayerId, t.status),
  ],
);

export const tradeItems = pgTable(
  'trade_items',
  {
    id: pk(),
    tradeId: uuid('trade_id')
      .notNull()
      .references(() => trades.id),
    /** 'offer' = given by the proposer, 'request' = given by the counterparty. */
    side: text('side').notNull(),
    itemKey: text('item_key').notNull(),
    qty: integer('qty').notNull(),
    instanceId: uuid('instance_id'),
  },
  (t) => [index('trade_items_trade_idx').on(t.tradeId)],
);

export const gifts = pgTable(
  'gifts',
  {
    id: pk(),
    seasonId: uuid('season_id').notNull(),
    fromPlayerId: uuid('from_player_id').notNull(),
    toPlayerId: uuid('to_player_id').notNull(),
    itemKey: text('item_key').notNull(),
    qty: integer('qty').notNull(),
    instanceId: uuid('instance_id'),
    createdAt: createdAt(),
  },
  (t) => [index('gifts_from_idx').on(t.fromPlayerId, t.createdAt)],
);

// ---------------------------------------------------------------- guilds + chat

export const guilds = pgTable(
  'guilds',
  {
    id: pk(),
    seasonId: uuid('season_id').notNull(),
    name: text('name').notNull(),
    tag: text('tag').notNull(),
    description: text('description').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('guilds_name_uniq').on(t.seasonId, sql`lower(${t.name})`)],
);

export const guildMembers = pgTable(
  'guild_members',
  {
    playerId: uuid('player_id')
      .primaryKey()
      .references(() => players.id),
    guildId: uuid('guild_id')
      .notNull()
      .references(() => guilds.id),
    rank: text('rank').notNull(),
    joinedAt: createdAt(),
  },
  (t) => [index('guild_members_guild_idx').on(t.guildId)],
);

export const guildInvites = pgTable('guild_invites', {
  id: pk(),
  guildId: uuid('guild_id')
    .notNull()
    .references(() => guilds.id),
  playerId: uuid('player_id')
    .notNull()
    .references(() => players.id),
  invitedByPlayerId: uuid('invited_by_player_id').notNull(),
  status: text('status').notNull().default('open'),
  createdAt: createdAt(),
  expiresAt: ts('expires_at').notNull(),
});

/** Vault audit log. Balances live in inventory_stacks with holder g:<guildId>. */
export const guildVaultEntries = pgTable(
  'guild_vault_entries',
  {
    id: pk(),
    guildId: uuid('guild_id').notNull(),
    playerId: uuid('player_id').notNull(),
    itemKey: text('item_key').notNull(),
    instanceId: uuid('instance_id'),
    /** Positive = deposit, negative = withdrawal. */
    qty: integer('qty').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('vault_guild_idx').on(t.guildId, t.createdAt)],
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: pk(),
    seasonId: uuid('season_id'),
    /** 'global' or 'guild:<id>'. */
    channel: text('channel').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    displayName: text('display_name').notNull(),
    body: text('body').notNull(),
    system: boolean('system').notNull().default(false),
    hidden: boolean('hidden').notNull().default(false),
    reportCount: integer('report_count').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('chat_channel_idx').on(t.channel, t.createdAt)],
);

// ---------------------------------------------------------------- world: clues, events, milestones

export const clues = pgTable(
  'clues',
  {
    id: pk(),
    seasonId: uuid('season_id').notNull(),
    kind: text('kind').notNull(), // 'scheduled' | 'auto' | 'hint'
    title: text('title').notNull(),
    body: text('body').notNull(),
    revealsRecipe: text('reveals_recipe'),
    /** For hints: only this player sees it. */
    playerId: uuid('player_id'),
    publishAt: ts('publish_at').notNull(),
    publishedAt: ts('published_at'),
    createdAt: createdAt(),
  },
  (t) => [index('clues_publish_idx').on(t.seasonId, t.publishedAt, t.publishAt)],
);

export const worldEvents = pgTable(
  'world_events',
  {
    id: pk(),
    seasonId: uuid('season_id').notNull(),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    /** { items?: string[], multiplier: number } */
    params: jsonb('params').$type<{ items?: string[]; multiplier: number }>().notNull(),
    announceAt: ts('announce_at').notNull(),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    announced: boolean('announced').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index('events_season_idx').on(t.seasonId, t.startsAt)],
);

/** Public timeline: components crafted, rituals, big trades, announcements. */
export const seasonMilestones = pgTable(
  'season_milestones',
  {
    id: pk(),
    seasonId: uuid('season_id').notNull(),
    kind: text('kind').notNull(),
    playerId: uuid('player_id'),
    guildId: uuid('guild_id'),
    itemKey: text('item_key'),
    title: text('title').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index('milestones_season_idx').on(t.seasonId, t.createdAt)],
);

export const rituals = pgTable('rituals', {
  id: pk(),
  seasonId: uuid('season_id').notNull(),
  playerId: uuid('player_id')
    .notNull()
    .references(() => players.id),
  status: text('status').notNull().default('active'),
  startedAt: createdAt(),
  completesAt: ts('completes_at').notNull(),
  relicInstanceId: uuid('relic_instance_id'),
});

// ---------------------------------------------------------------- results + cosmetics

export const seasonResults = pgTable('season_results', {
  seasonId: uuid('season_id')
    .primaryKey()
    .references(() => seasons.id),
  winnerPlayerId: uuid('winner_player_id'),
  winnerUserId: uuid('winner_user_id'),
  winnerName: text('winner_name'),
  winnerGuildName: text('winner_guild_name'),
  relicName: text('relic_name').notNull(),
  endedAt: ts('ended_at').notNull(),
  durationMs: integer('duration_ms').notNull(),
  contributors: jsonb('contributors')
    .$type<{ userId: string; playerId: string; name: string; role: string; items: string[] }[]>()
    .notNull(),
  standings: jsonb('standings').$type<Record<string, unknown>[]>().notNull(),
  stats: jsonb('stats').$type<Record<string, unknown>>().notNull(),
});

export const hallOfFame = pgTable(
  'hall_of_fame',
  {
    id: pk(),
    seasonId: uuid('season_id').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    displayName: text('display_name').notNull(),
    kind: text('kind').notNull(), // 'winner' | 'contributor'
    role: text('role').notNull(),
    guildName: text('guild_name'),
    createdAt: createdAt(),
  },
  (t) => [index('hof_season_idx').on(t.seasonId)],
);

export const cosmetics = pgTable('cosmetics', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** frame | title | name_color | banner | trail | badge */
  kind: text('kind').notNull(),
  description: text('description').notNull(),
  oneOfOne: boolean('one_of_one').notNull().default(false),
  seasonId: uuid('season_id'),
  /** Shown up front when monetisation is enabled (M13). Null = not for sale. */
  priceCents: integer('price_cents'),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
});

export const userCosmetics = pgTable(
  'user_cosmetics',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cosmeticId: text('cosmetic_id')
      .notNull()
      .references(() => cosmetics.id),
    source: text('source').notNull(),
    equipped: boolean('equipped').notNull().default(false),
    acquiredAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.cosmeticId] })],
);

export const referrals = pgTable(
  'referrals',
  {
    id: pk(),
    seasonId: uuid('season_id').notNull(),
    inviterPlayerId: uuid('inviter_player_id').notNull(),
    inviteePlayerId: uuid('invitee_player_id').notNull().unique(),
    rewardedAt: ts('rewarded_at'),
    createdAt: createdAt(),
  },
  (t) => [index('referrals_inviter_idx').on(t.inviterPlayerId)],
);

// ---------------------------------------------------------------- moderation + ops

export const reports = pgTable('reports', {
  id: pk(),
  reporterUserId: uuid('reporter_user_id').references(() => users.id, { onDelete: 'set null' }),
  targetUserId: uuid('target_user_id').references(() => users.id, { onDelete: 'set null' }),
  messageId: uuid('message_id'),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('open'),
  resolution: text('resolution'),
  resolvedByUserId: uuid('resolved_by_user_id'),
  resolvedAt: ts('resolved_at'),
  createdAt: createdAt(),
});

export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    actorUserId: uuid('actor_user_id'),
    action: text('action').notNull(),
    target: text('target'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index('audit_created_idx').on(t.createdAt)],
);

export const alerts = pgTable('alerts', {
  id: pk(),
  kind: text('kind').notNull(),
  message: text('message').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  acknowledged: boolean('acknowledged').notNull().default(false),
  createdAt: createdAt(),
});

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: uuid('user_id').notNull(),
    key: text('key').notNull(),
    statusCode: integer('status_code'),
    response: jsonb('response'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);
