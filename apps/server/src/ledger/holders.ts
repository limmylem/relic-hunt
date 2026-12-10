/**
 * Ledger holders are strings. Player, guild and escrow holders have balances
 * (stack rows). System holders are infinite sources/sinks with no stack rows.
 */
export type Holder = string;

export const holder = {
  player: (id: string): Holder => `p:${id}`,
  guild: (id: string): Holder => `g:${id}`,
  tradeEscrow: (id: string): Holder => `e:trade:${id}`,
  orderEscrow: (id: string): Holder => `e:order:${id}`,
  ritualEscrow: (id: string): Holder => `e:ritual:${id}`,
  /** Craft inputs in progress, consumed crafts and minted outputs. */
  craft: 'sys:craft' as Holder,
  gather: 'sys:gather' as Holder,
  npc: 'sys:npc' as Holder,
  /** Burned Gold (fees, sinks). */
  burn: 'sys:burn' as Holder,
  /** Starting Gold and admin grants. */
  grant: 'sys:grant' as Holder,
};

export const isSystem = (h: Holder): boolean => h.startsWith('sys:');
export const playerIdOf = (h: Holder): string | null => (h.startsWith('p:') ? h.slice(2) : null);
