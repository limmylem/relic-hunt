import { z } from 'zod';

export const idSchema = z.string().uuid();
export const itemKeySchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9_]+$/);
export const qtySchema = z.number().int().positive().max(1_000_000);
export const idParams = z.object({ id: idSchema });
export type IdParams = z.infer<typeof idParams>;
