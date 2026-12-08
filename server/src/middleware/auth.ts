import { createMiddleware } from 'hono/factory';
import type { User } from '../generated/prisma/client';
import { AppError } from '../lib/errors';
import { getDb } from '../lib/db';
import { countingD1, type D1Stats } from '../lib/d1Stats';
import { withD1Retry } from '../lib/d1Retry';
import { endSession, readSession } from '../lib/session';
import type { AppEnv } from '../types';

/**
 * Signed-in users are kept in memory briefly so most requests (like the 8s
 * notification check) skip a database read. A change to a user is picked up
 * within USER_TTL_MS everywhere, and at once in the instance that made it.
 */
const USER_TTL_MS = 60_000;
const userCache = new Map<string, { user: User; at: number }>();

export function forgetCachedUser(id: string): void {
  userCache.delete(id);
}

/** Attaches the Prisma client and the signed-in (active) user, if any. */
export const loadUser = createMiddleware<AppEnv>(async (c, next) => {
  const stats: D1Stats | null = c.env.DEBUG_D1_STATS === '1' ? { queries: 0, rowsRead: 0, rowsWritten: 0 } : null;
  const d1 = stats ? countingD1(c.env.DB, stats) : c.env.DB;
  const db = getDb(d1);
  c.set('d1', d1);
  c.set('db', db);
  const session = await readSession(c);
  const userId = session?.userId;
  if (session && userId) {
    let cached = userCache.get(userId);
    if (!cached || Date.now() - cached.at > USER_TTL_MS) {
      const user = await withD1Retry(() => db.user.findUnique({ where: { id: userId } }));
      cached = user ? { user, at: Date.now() } : undefined;
      if (cached) userCache.set(userId, cached);
      else userCache.delete(userId);
    }
    if (cached?.user.isActive && cached.user.sessionVersion === session.sessionVersion) {
      c.set('user', cached.user);
    } else {
      // Signed out remotely, deactivated, or deleted: drop the stale cookie.
      endSession(c);
    }
  }
  await next();
  if (stats && c.req.header('Upgrade') !== 'websocket') {
    c.header('X-D1-Queries', String(stats.queries));
    c.header('X-D1-Rows-Read', String(stats.rowsRead));
    c.header('X-D1-Rows-Written', String(stats.rowsWritten));
  }
});

export const requireAuth = createMiddleware<AppEnv & { Variables: { user: User } }>(async (c, next) => {
  if (!c.get('user')) throw new AppError(401, 'Authentication required', 'UNAUTHENTICATED');
  await next();
});

/** Main admins and team admins (team admins are limited to their own team in the routes). */
export const requireAdmin = createMiddleware<AppEnv & { Variables: { user: User } }>(async (c, next) => {
  const user = c.get('user');
  if (!user) throw new AppError(401, 'Authentication required', 'UNAUTHENTICATED');
  if (user.role !== 'super_admin' && user.role !== 'admin') throw new AppError(403, 'Admin access required', 'FORBIDDEN');
  await next();
});
