import type { Role } from './config/content';

export type Tier = 1 | 2 | 3 | 4;

export interface ItemType {
  key: string;
  name: string;
  /** 1 raw, 2 intermediate, 3 component, 4 relic. */
  tier: Tier;
  /** Role that gathers (tier 1) or crafts (tier 2/3) it. Null for the Relic. */
  role: Role | null;
  /** True for rare raw variants. */
  rare: boolean;
  /** Stackable items live in inventory_stacks; others are unique item_instances. */
  stackable: boolean;
  /** Reference value in Gold (NPC pricing, metrics). */
  refValue: number;
  /** Whether the item decays (tier 2 and 3). */
  decays: boolean;
}

export interface RecipeInput {
  item: string;
  qty: number;
}

export interface Recipe {
  /** Output item key; one recipe per craftable item. */
  output: string;
  /** Role allowed to craft it; null means anyone (the Relic at the Altar). */
  role: Role | null;
  tier: Tier;
  inputs: RecipeInput[];
  energyCost: number;
  durationMinutes: number;
}

export interface DifficultyReport {
  /** Raw units (non-rare) needed for one Relic, by the role that gathers them. */
  rawCostByRole: Record<Role, number>;
  totalRawCost: number;
  rareCount: number;
  /** Sum of action-minutes along the longest dependency chain. */
  criticalPathMinutes: number;
  /** Count of recipe input edges whose input is produced by a different role. */
  crossRoleEdges: number;
  /** For each role, the number of other roles it depends on. */
  dependsOnRoles: Record<Role, number>;
  componentsByRole: Record<Role, number>;
  /** Approximate energy for one Relic assuming average yields. */
  estimatedEnergy: number;
}

export interface SeasonDefinition {
  seed: string;
  attempt: number;
  theme: string;
  relic: { key: string; name: string; components: string[] };
  items: ItemType[];
  recipes: Recipe[];
  /** Rare item key → roles that can find it (home role first). */
  rareSources: Record<string, Role[]>;
  difficulty: DifficultyReport;
}

export type SeasonStatus =
  | 'scheduled'
  | 'registration'
  | 'live'
  | 'ritual'
  | 'paused'
  | 'ended'
  | 'archived';

export type ActionKind = 'gather' | 'craft';
export type ActionStatus = 'queued' | 'active' | 'done' | 'cancelled';

export type WorldEventKind = 'yield_boost' | 'rare_rush' | 'demand_surge';
