import type { Db } from './db/client';
import type { Env } from './env';
import type { Hub } from './ws/hub';
import type { FastifyBaseLogger } from 'fastify';

/** Shared services passed to every module. */
export interface AppCtx {
  db: Db;
  env: Env;
  hub: Hub;
  log: FastifyBaseLogger;
}
