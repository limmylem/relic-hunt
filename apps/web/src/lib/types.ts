import type { ItemType, Recipe, Role, RoleDef, RegionDef, SeasonStatus } from '@relic/shared';

export interface Me {
  user: {
    id: string;
    displayName: string;
    bio: string;
    isAdmin: boolean;
    email: string | null;
    anonymousOnTracker: boolean;
    createdAt: string;
    mutedUntil: string | null;
  } | null;
  csrfToken?: string;
  seasonId?: string | null;
  playerId?: string | null;
  pendingInvite?: string | null;
}

export interface Meta {
  title: string;
  tagline: string;
  roles: Record<Role, RoleDef>;
  regions: RegionDef[];
  config: Record<string, number | boolean>;
}

export interface PublicSeason {
  id: string;
  number: number;
  name: string;
  status: SeasonStatus;
  theme: string;
  timeMultiplier: number;
  isMini: boolean;
  registrationAt: string;
  startsAt: string;
  liveAt: string | null;
  endedAt: string | null;
  relic: { name: string; components: { key: string; name: string; role: Role }[] };
  antiStallTier: number;
  pausedReason: string | null;
}

export interface Stack {
  itemKey: string;
  qty: number;
  condition: number;
}
export interface Instance {
  id: string;
  itemKey: string;
  condition: number;
  craftedByPlayerId: string | null;
  craftedAt: string;
  provenance: { holder: string; at: string; reason: string }[];
}
export interface Inventory {
  gold: number;
  stacks: Stack[];
  instances: Instance[];
}

export interface Action {
  id: string;
  kind: 'gather' | 'craft';
  status: string;
  params: Record<string, string>;
  energyCost: number;
  startsAt: string;
  endsAt: string;
  result: {
    items?: { item: string; qty: number }[];
    success?: boolean;
    refunds?: { item: string; qty: number }[];
  } | null;
}

export interface PlayerState {
  player: {
    id: string;
    role: Role;
    region: string;
    roleChanges: number;
    energy: {
      energy: number;
      bonus: number;
      total: number;
      max: number;
      nextPointInMs: number | null;
    };
    capacity: number;
    used: number;
    storageLevel: number;
    storageUpgradeCost: number;
    guildId: string | null;
    inviteCode: string;
    canClaimDaily: boolean;
  } | null;
  actions: { pending: Action[]; recent: Action[] };
  inventory: Inventory;
  now: string;
}

export interface Catalogue {
  items: ItemType[];
  recipes: (Recipe & { revealed: boolean })[];
  rareSources: Record<string, Role[]>;
}

export interface Contender {
  kind: 'player' | 'guild';
  id: string;
  name: string;
  role?: Role;
  guildTag?: string | null;
  components: number;
  componentKeys: string[];
}
export interface Tracker {
  players: Contender[];
  guilds: Contender[];
  componentsCrafted: number;
}
export interface Ritual {
  id: string;
  startedAt: string;
  completesAt: string;
  playerName: string;
}
export interface Clue {
  id: string;
  title: string;
  body: string;
  kind: string;
  publishedAt: string;
  private?: boolean;
}
export interface WorldEvent {
  id: string;
  kind: string;
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  active: boolean;
  upcoming: boolean;
  earlyIntel: boolean;
}
export interface Milestone {
  id: string;
  kind: string;
  title: string;
  createdAt: string;
  itemKey?: string | null;
}
