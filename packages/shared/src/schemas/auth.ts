import { z } from 'zod';

export const magicLinkRequest = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  inviteCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{4,16}$/)
    .optional(),
});
export type MagicLinkRequest = z.infer<typeof magicLinkRequest>;

export const magicVerifyQuery = z.object({ token: z.string().min(10).max(200) });

export const profileUpdate = z.object({
  displayName: z
    .string()
    .trim()
    .min(3)
    .max(24)
    .regex(/^[A-Za-z0-9_\- ]+$/, 'Letters, numbers, spaces, - and _ only')
    .optional(),
  bio: z.string().trim().max(280).optional(),
  anonymousOnTracker: z.boolean().optional(),
});
export type ProfileUpdate = z.infer<typeof profileUpdate>;
