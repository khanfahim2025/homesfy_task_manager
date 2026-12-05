import { PrismaD1 } from '@prisma/adapter-d1';
import { PrismaClient } from '../generated/prisma/client';

/**
 * A new Prisma client for every request (and every cron run).
 *
 * Never cache it at module level: Workers forbid sharing I/O objects between
 * requests, so a client reused by overlapping requests resolves one request's
 * promises inside another's context and the runtime kills them as "hung".
 * With the D1 adapter, creating a client is cheap (no engine, no connection).
 */
export function getDb(d1: D1Database): PrismaClient {
  return new PrismaClient({ adapter: new PrismaD1(d1) });
}
