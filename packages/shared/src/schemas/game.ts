import { z } from 'zod';
import { ROLES, REGIONS } from '../config/content';
import { itemKeySchema, qtySchema } from './common';

export const roleSchema = z.enum(ROLES);
export const regionSchema = z.enum(REGIONS.map((r) => r.key) as [string, ...string[]]);
const inviteCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{4,16}$/);

export const joinSeasonBody = z.object({
  role: roleSchema,
  region: regionSchema.optional(),
  inviteCode: inviteCode.optional(),
});
export type JoinSeasonBody = z.infer<typeof joinSeasonBody>;

export const changeRoleBody = z.object({ role: roleSchema });
export const changeRegionBody = z.object({ region: regionSchema });

export const gatherBody = z.object({ raw: itemKeySchema });
export const craftBody = z.object({ output: itemKeySchema });
export type GatherBody = z.infer<typeof gatherBody>;
export type CraftBody = z.infer<typeof craftBody>;

export const repairBody = z.union([
  z.object({ itemKey: itemKeySchema, instanceId: z.undefined().optional() }),
  z.object({ instanceId: z.string().uuid(), itemKey: z.undefined().optional() }),
]);

export const orderBody = z.object({
  itemKey: itemKeySchema,
  side: z.enum(['buy', 'sell']),
  price: z.number().int().positive(),
  qty: qtySchema,
  /** Immediate-or-cancel: unfilled remainder is not rested on the book. */
  ioc: z.boolean().optional(),
});
export type OrderBody = z.infer<typeof orderBody>;

export const npcTradeBody = z.object({
  itemKey: itemKeySchema,
  side: z.enum(['buy', 'sell']),
  qty: qtySchema,
  /** The quote the player saw; the request fails if the price got worse. */
  expectedPrice: z.number().int().positive(),
});

const tradeLine = z.union([
  z.object({ itemKey: itemKeySchema, qty: qtySchema }),
  z.object({ instanceId: z.string().uuid() }),
]);
export type TradeLine = z.infer<typeof tradeLine>;

export const createTradeBody = z
  .object({
    toPlayerName: z.string().trim().min(1).max(40),
    offer: z.array(tradeLine).max(10),
    request: z.array(tradeLine).max(10),
    message: z.string().trim().max(280).default(''),
  })
  .refine((b) => b.offer.length + b.request.length > 0, 'A trade needs at least one item');
export type CreateTradeBody = z.infer<typeof createTradeBody>;

export const giftBody = z.object({
  toPlayerName: z.string().trim().min(1).max(40),
  line: tradeLine,
});

export const createGuildBody = z.object({
  name: z
    .string()
    .trim()
    .min(3)
    .max(24)
    .regex(/^[A-Za-z0-9 '-]+$/),
  tag: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,5}$/),
  description: z.string().trim().max(280).default(''),
});
export const guildInviteBody = z.object({ playerName: z.string().trim().min(1).max(40) });
export const guildRankBody = z.object({
  playerId: z.string().uuid(),
  rank: z.enum(['officer', 'member']),
});
export const guildKickBody = z.object({ playerId: z.string().uuid() });
export const vaultBody = z.object({ line: tradeLine });

export const chatBody = z.object({
  channel: z.enum(['global', 'guild']),
  body: z.string().trim().min(1).max(280),
});
export const reportBody = z.object({
  messageId: z.string().uuid().optional(),
  targetUserId: z.string().uuid().optional(),
  reason: z.string().trim().min(3).max(500),
});
