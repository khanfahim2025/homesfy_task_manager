import type { Prisma } from '../generated/prisma/client';

/**
 * Closed tasks stay on the board for this many days. Older ones are left out of
 * the list and its live updates (they are fetched only from "Show older closed
 * tasks"), so the list stays small however much history builds up.
 * The client prunes with the same number (client/src/lib/taskSync.ts).
 */
export const CLOSED_VISIBLE_DAYS = 7;

export function closedCutoff(now = Date.now()): Date {
  return new Date(now - CLOSED_VISIBLE_DAYS * 24 * 60 * 60 * 1000);
}

/** Every task except ones closed before the cutoff. */
export function recentTasksWhere(now = Date.now()): Prisma.TaskWhereInput {
  return {
    OR: [{ status: { not: 'closed' } }, { closedAt: null }, { closedAt: { gte: closedCutoff(now) } }],
  };
}

/** Only tasks closed before the cutoff (the "older closed tasks" list). */
export function archivedTasksWhere(now = Date.now()): Prisma.TaskWhereInput {
  return { status: 'closed', closedAt: { lt: closedCutoff(now) } };
}

/**
 * Long text the board never shows. The task page loads the full task on its own
 * (GET /tasks/:id), so the list leaves these out.
 */
export const TASK_LIST_OMIT = {
  gtmHead: true,
  gtmBody: true,
  locationIframe: true,
  templateUrl: true,
  docFileLink: true,
} as const satisfies Prisma.TaskOmit;
