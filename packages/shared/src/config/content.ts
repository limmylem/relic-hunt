/**
 * Baseline content: roles and tier-1 raw resources. Everything else (tier-2
 * intermediates, tier-3 components, the Relic) is generated per season.
 */

export const ROLES = ['miner', 'explorer', 'smith', 'trader'] as const;
export type Role = (typeof ROLES)[number];

export interface RoleDef {
  key: Role;
  name: string;
  blurb: string;
  perk: string;
}

export const ROLE_DEFS: Record<Role, RoleDef> = {
  miner: {
    key: 'miner',
    name: 'Miner',
    blurb: 'Digs ore, stone and crystal from the deep places.',
    perk: 'Higher chance of rare finds.',
  },
  explorer: {
    key: 'explorer',
    name: 'Explorer',
    blurb: 'Roams the wilds for herbs, timber and lost lore.',
    perk: 'Sees world events early and can reveal clue hints.',
  },
  smith: {
    key: 'smith',
    name: 'Smith',
    blurb: 'Works coal, clay and sand into useful things.',
    perk: 'Crafts faster and fails less often.',
  },
  trader: {
    key: 'trader',
    name: 'Trader',
    blurb: 'Runs caravans for salt, cloth and spice.',
    perk: 'Lower market fees; can open escrow contracts and bulk orders.',
  },
};

export interface RawResourceDef {
  key: string;
  name: string;
  role: Role;
  /** Display name of the rare variant; season skins may prefix it. */
  rareName: string;
  /** Relative base value used for NPC pricing and raw-cost accounting. */
  baseValue: number;
}

/** 12 base raws, 3 per role. Keys are stable across seasons. */
export const RAW_RESOURCES: readonly RawResourceDef[] = [
  { key: 'iron_ore', name: 'Iron Ore', role: 'miner', rareName: 'Starforged Iron', baseValue: 4 },
  { key: 'stone', name: 'Stone', role: 'miner', rareName: 'Runestone', baseValue: 3 },
  { key: 'crystal', name: 'Crystal', role: 'miner', rareName: 'Heartcrystal', baseValue: 6 },
  { key: 'herbs', name: 'Herbs', role: 'explorer', rareName: 'Moonpetal', baseValue: 3 },
  { key: 'timber', name: 'Timber', role: 'explorer', rareName: 'Elderwood', baseValue: 4 },
  {
    key: 'lore',
    name: 'Lore Fragments',
    role: 'explorer',
    rareName: 'Lost Codex Page',
    baseValue: 6,
  },
  { key: 'coal', name: 'Coal', role: 'smith', rareName: 'Everburning Coal', baseValue: 3 },
  { key: 'clay', name: 'Clay', role: 'smith', rareName: 'Kiln-Blessed Clay', baseValue: 4 },
  { key: 'sand', name: 'Sand', role: 'smith', rareName: 'Glass Sand', baseValue: 5 },
  { key: 'salt', name: 'Salt', role: 'trader', rareName: 'Royal Salt', baseValue: 3 },
  { key: 'cloth', name: 'Cloth', role: 'trader', rareName: 'Silkweave', baseValue: 5 },
  { key: 'spice', name: 'Spice', role: 'trader', rareName: 'Saffron Ember', baseValue: 5 },
];

/** Key of a raw's rare variant. */
export const rareKey = (rawKey: string): string => `${rawKey}__rare`;

/** Gold is stored as an ordinary stackable item with this key. */
export const GOLD = 'gold';

/** World regions: simple cards that modify yields for certain raws. */
export interface RegionDef {
  key: string;
  name: string;
  description: string;
  /** Yield multiplier for raws gathered here, by raw key. Missing = 1. */
  yieldBonus: Record<string, number>;
}

export const REGIONS: readonly RegionDef[] = [
  {
    key: 'deepholds',
    name: 'The Deepholds',
    description: 'Old mines under the mountain. Rich in ore, poor in everything else.',
    yieldBonus: { iron_ore: 1.3, crystal: 1.2, stone: 1.1, herbs: 0.8, timber: 0.8 },
  },
  {
    key: 'greenreach',
    name: 'Greenreach',
    description: 'Forest and meadow. Herbs and timber grow thick here.',
    yieldBonus: { herbs: 1.3, timber: 1.3, lore: 1.1, iron_ore: 0.8 },
  },
  {
    key: 'emberflats',
    name: 'Emberflats',
    description: 'Scorched plains of coal seams and glassy sand.',
    yieldBonus: { coal: 1.3, sand: 1.3, clay: 1.1, herbs: 0.8 },
  },
  {
    key: 'saltroad',
    name: 'The Salt Road',
    description: 'Caravan routes between coastal markets.',
    yieldBonus: { salt: 1.3, cloth: 1.2, spice: 1.2, crystal: 0.8 },
  },
  {
    key: 'crossroads',
    name: 'Crossroads',
    description: 'A little of everything, nothing in plenty.',
    yieldBonus: {},
  },
];

/** Name pools for per-season themed skins. Generator picks one theme per season. */
export interface ThemeDef {
  key: string;
  relicName: string;
  adjectives: readonly string[];
  intermediateNouns: readonly string[];
  componentNouns: readonly string[];
}

export const THEMES: readonly ThemeDef[] = [
  {
    key: 'ember',
    relicName: 'The Ember Crown',
    adjectives: [
      'Smoldering',
      'Ashen',
      'Cinder',
      'Scorched',
      'Molten',
      'Glowing',
      'Burnt',
      'Flared',
      'Kindled',
      'Charred',
      'Blazing',
      'Sooty',
    ],
    intermediateNouns: [
      'Ingot',
      'Tincture',
      'Plank',
      'Brick',
      'Bolt',
      'Pane',
      'Rope',
      'Resin',
      'Powder',
      'Lens',
      'Weave',
      'Paste',
      'Rivet',
      'Salve',
    ],
    componentNouns: [
      'Circlet',
      'Heart',
      'Sigil',
      'Spire',
      'Mantle',
      'Lantern',
      'Seal',
      'Chalice',
      'Key',
    ],
  },
  {
    key: 'tide',
    relicName: 'The Drowned Compass',
    adjectives: [
      'Briny',
      'Tidal',
      'Coral',
      'Abyssal',
      'Foamed',
      'Pearled',
      'Salted',
      'Sunken',
      'Misty',
      'Deep',
      'Kelp',
      'Storm',
    ],
    intermediateNouns: [
      'Ingot',
      'Draught',
      'Beam',
      'Tile',
      'Coil',
      'Glass',
      'Net',
      'Tar',
      'Dust',
      'Prism',
      'Sail',
      'Glue',
      'Hook',
      'Balm',
    ],
    componentNouns: [
      'Needle',
      'Shell',
      'Anchor',
      'Mirror',
      'Bell',
      'Chart',
      'Lodestone',
      'Horn',
      'Ring',
    ],
  },
  {
    key: 'frost',
    relicName: 'The Winter Throne',
    adjectives: [
      'Frozen',
      'Rimed',
      'Glacial',
      'Pale',
      'Hoar',
      'Bitter',
      'Snowbound',
      'Icy',
      'Crisp',
      'Silent',
      'Northern',
      'Gelid',
    ],
    intermediateNouns: [
      'Bar',
      'Elixir',
      'Stave',
      'Block',
      'Thread',
      'Shard',
      'Cord',
      'Wax',
      'Salt',
      'Lens',
      'Fur',
      'Mortar',
      'Nail',
      'Ointment',
    ],
    componentNouns: [
      'Crown',
      'Scepter',
      'Banner',
      'Orb',
      'Cloak',
      'Tome',
      'Throne-Leg',
      'Brazier',
      'Hearthstone',
    ],
  },
  {
    key: 'verdant',
    relicName: 'The Worldseed',
    adjectives: [
      'Verdant',
      'Mossy',
      'Blooming',
      'Thorned',
      'Rooted',
      'Sylvan',
      'Wild',
      'Dewy',
      'Gnarled',
      'Leafy',
      'Sprouting',
      'Amber',
    ],
    intermediateNouns: [
      'Ingot',
      'Extract',
      'Lath',
      'Pot',
      'Twine',
      'Bead',
      'Basket',
      'Sap',
      'Meal',
      'Loupe',
      'Linen',
      'Clay',
      'Peg',
      'Poultice',
    ],
    componentNouns: [
      'Husk',
      'Root',
      'Bloom',
      'Bough',
      'Seedpod',
      'Rain-Bell',
      'Loam',
      'Hive',
      'Acorn',
    ],
  },
];
