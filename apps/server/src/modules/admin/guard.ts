import type { FastifyRequest } from 'fastify';
import type { DbOrTx } from '../../db/tx';
import { auditLog } from '../../db/schema';
import { forbidden } from '../../lib/errors';
import { requireUser, type AuthedUser } from '../../lib/http';

export function requireAdmin(req: FastifyRequest): AuthedUser {
  const u = requireUser(req);
  if (!u.isAdmin) throw forbidden('Admins only');
  return u;
}

export async function audit(
  db: DbOrTx,
  actor: string | null,
  action: string,
  target: string | null,
  data: Record<string, unknown> = {},
) {
  await db.insert(auditLog).values({ actorUserId: actor, action, target, data });
}
