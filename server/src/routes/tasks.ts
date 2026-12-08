import { Hono } from 'hono';
import type { Prisma, PrismaClient, User } from '../generated/prisma/client';
import { parseLocationEmbed } from '../lib/locationEmbed';
import { normalizeDomain } from '../lib/domain';
import { readTasksVersion } from '../live';
import { AppError } from '../lib/errors';
import { stringifyRecurrence } from '../lib/recurrence';
import { timestampsForStatusChange } from '../lib/taskTimestamps';
import {
  assertTaskAccess,
  assertTaskDeleteAccess,
  canManageTeam,
  canEditTask,
  isMainAdmin,
  taskVisibilityWhere,
} from '../lib/taskAccess';
import {
  buildMemberCreateData,
  buildMemberUpdateData,
  notifyAssignees,
  resolveAssigneeIds,
  resolveProjectId,
  serializeTask,
  taskInclude,
  countsFor,
  serializeOne,
} from '../services/taskService';
import { awardTaskCompletionPoints, getLeaderboard } from '../services/scoreService';
import { createTaskSchema, statusSchema, taskQuerySchema, updateTaskSchema } from '../validators/task';
import { commentsRouter } from './comments';
import { taskAttachmentsRouter } from './attachments';
import { D1_SAFE_PAGE_SIZE, loadInChunks } from '../lib/batches';
import { withD1Retry } from '../lib/d1Retry';
import { TASK_LIST_OMIT, archivedTasksWhere, recentTasksWhere } from '../lib/taskWindow';
import type { AuthedEnv } from '../types';

export const tasksRouter = new Hono<AuthedEnv>();

type TaskQuery = ReturnType<typeof taskQuerySchema.parse>;

function visibleWhere(user: User): Prisma.TaskWhereInput {
  return taskVisibilityWhere(user);
}

function buildTaskListWhere(user: User, query: TaskQuery): Prisma.TaskWhereInput {
  const filters: Prisma.TaskWhereInput[] = [visibleWhere(user)];
  if (query.team) filters.push({ team: query.team });
  if (query.status) filters.push({ status: query.status });
  if (query.priority) filters.push({ priority: query.priority });
  if (query.category) filters.push({ category: query.category });
  if (query.projectId) filters.push({ projectId: query.projectId });
  if (query.assigneeId) filters.push({ assigneeId: query.assigneeId });
  if (query.q) {
    // SQLite LIKE is case-insensitive for ASCII, so no `mode` is needed.
    filters.push({
      OR: [
        { title: { contains: query.q } },
        { projectId: { contains: query.q } },
        { project: { is: { OR: [{ name: { contains: query.q } }, { projectCode: { contains: query.q } }] } } },
      ],
    });
  }
  return { AND: filters };
}

/** Text fields that are copied as-is (empty → null). */
const TEXT_FIELDS = [
  'description',
  'domainName',
  'templateUrl',
  'docFileLink',
  'gtmHead',
  'gtmBody',
  'contentText',
  'contentUrls',
] as const;

/**
 * Points change only when tasks are completed, so each leaderboard is kept for
 * a short while per Worker instance instead of being recounted on every board load.
 * Keyed by what getLeaderboard scopes on, so nobody sees another scope's board.
 */
const LEADERBOARD_TTL_MS = 2 * 60_000;
const leaderboardCache = new Map<string, { at: number; value: Awaited<ReturnType<typeof getLeaderboard>> }>();

tasksRouter.get('/points/leaderboard', async (c) => {
  const { team } = taskQuerySchema.pick({ team: true }).parse(c.req.query());
  const { user } = c.var;
  const scope =
    user.role === 'member'
      ? `member:${user.id}`
      : user.role === 'manager' || user.role === 'admin'
        ? `team:${user.team}`
        : `all:${team ?? ''}`;
  const cached = leaderboardCache.get(scope);
  if (cached && Date.now() - cached.at < LEADERBOARD_TTL_MS) return c.json({ leaderboard: cached.value });
  const value = await withD1Retry(() => getLeaderboard(c.var.db, user, team));
  if (leaderboardCache.size > 200) leaderboardCache.clear();
  leaderboardCache.set(scope, { at: Date.now(), value });
  return c.json({ leaderboard: value });
});

/**
 * Cheap change marker the client polls instead of re-fetching every task.
 * One row kept current by triggers (migration 0003); the list itself is still
 * filtered per user, so this counter reveals nothing about other people's tasks.
 */
tasksRouter.get('/version', async (c) =>
  c.json({ version: await withD1Retry(() => readTasksVersion(c.var.d1)) })
);

/**
 * The board's rows for these task ids (already in board order), with their
 * relations, loaded by primary key in chunks that stay under D1's 100-parameter
 * limit (see lib/batches). Long text the board never shows is left out.
 */
async function loadTaskList(db: PrismaClient, ids: string[]) {
  return loadInChunks(ids, async (chunk) => {
    const [rows, counts] = await Promise.all([
      db.task.findMany({
        where: { id: { in: chunk } },
        omit: TASK_LIST_OMIT,
        include: {
          ...taskInclude,
          // Latest comment only, so the bell can say who commented or tagged you.
          comments: {
            take: 1,
            orderBy: { createdAt: 'desc' },
            select: { body: true, authorId: true, author: { select: { name: true } } },
          },
        },
      }),
      countsFor(db, chunk),
    ]);
    return rows.map(({ comments, ...task }) => ({
      ...serializeTask(task, counts.get(task.id)!),
      lastComment: comments[0] ?? null,
    }));
  });
}

/** Ids of matching tasks in board order (newest first): one pass over the tasks table. */
async function boardOrderIds(db: PrismaClient, where: Prisma.TaskWhereInput): Promise<string[]> {
  const rows = await db.task.findMany({
    where,
    select: { id: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  return rows.map((t) => t.id);
}

/**
 * The full board: every visible task except ones closed more than
 * CLOSED_VISIBLE_DAYS ago. `cursor` is the change counter at the time of
 * reading; pass it to /tasks/changes to get only what changed after.
 */
tasksRouter.get('/', async (c) => {
  const query = taskQuerySchema.parse(c.req.query());
  const { db, d1, user } = c.var;
  const result = await withD1Retry(async () => {
    // Read the counter first: a change made while the list loads is then
    // fetched again by the next /changes call instead of being missed.
    const cursor = Number(await readTasksVersion(d1));
    const ids = await boardOrderIds(db, { AND: [buildTaskListWhere(user, query), recentTasksWhere()] });
    return { cursor, tasks: await loadTaskList(db, ids) };
  });
  return c.json(result);
});

/** More changes than this since a browser's last sync: it reloads the full board instead. */
const MAX_CHANGES = 300;

/**
 * Only what changed since `since` (a cursor from / or an earlier /changes):
 * `tasks` are changed tasks this person can see, `removed` are ids to drop
 * (deleted, no longer visible, or closed long enough ago to leave the board).
 * `reset: true` means load the full board instead.
 */
tasksRouter.get('/changes', async (c) => {
  const since = Number(c.req.query('since'));
  if (!Number.isSafeInteger(since) || since < 0) {
    throw new AppError(400, 'since must be a cursor from the task list', 'BAD_CURSOR');
  }
  const { db, d1, user } = c.var;
  const result = await withD1Retry(async () => {
    const cursor = Number(await readTasksVersion(d1));
    // Ahead of the server (e.g. a restored database): start over.
    if (since > cursor) return { reset: true as const, cursor };
    if (since === cursor) return { cursor, tasks: [], removed: [] };

    const { results } = await d1
      .prepare('SELECT "task_id", "deleted" FROM "task_changes" WHERE "seq" > ? ORDER BY "seq" LIMIT ?')
      .bind(since, MAX_CHANGES + 1)
      .all<{ task_id: string; deleted: number }>();
    if (results.length > MAX_CHANGES) return { reset: true as const, cursor };

    const removed = new Set(results.filter((r) => r.deleted).map((r) => r.task_id));
    const changedIds = results.filter((r) => !r.deleted).map((r) => r.task_id);
    const visibleIds = new Set<string>();
    for (let i = 0; i < changedIds.length; i += D1_SAFE_PAGE_SIZE) {
      const chunk = changedIds.slice(i, i + D1_SAFE_PAGE_SIZE);
      const rows = await db.task.findMany({
        where: { AND: [visibleWhere(user), recentTasksWhere(), { id: { in: chunk } }] },
        select: { id: true },
      });
      for (const row of rows) visibleIds.add(row.id);
    }
    for (const id of changedIds) if (!visibleIds.has(id)) removed.add(id);
    return { cursor, tasks: await loadTaskList(db, [...visibleIds]), removed: [...removed] };
  });
  return c.json(result);
});

const ARCHIVE_PAGE_SIZE = 50;

/**
 * Tasks closed more than CLOSED_VISIBLE_DAYS ago, newest closed first, a page
 * at a time. Only loaded when someone asks for them. `q` searches them.
 * Pass the last page's `next` back as `before` + `beforeId` for the next page.
 */
tasksRouter.get('/archive', async (c) => {
  const query = taskQuerySchema.pick({ q: true, team: true }).parse(c.req.query());
  const before = c.req.query('before');
  const beforeId = c.req.query('beforeId');
  const beforeDate = before ? new Date(before) : null;
  if (beforeDate && (Number.isNaN(beforeDate.getTime()) || !beforeId)) {
    throw new AppError(400, 'Invalid page cursor', 'BAD_CURSOR');
  }
  const { db, user } = c.var;
  const result = await withD1Retry(async () => {
    const filters: Prisma.TaskWhereInput[] = [buildTaskListWhere(user, query), archivedTasksWhere()];
    if (beforeDate && beforeId) {
      filters.push({ OR: [{ closedAt: { lt: beforeDate } }, { closedAt: beforeDate, id: { lt: beforeId } }] });
    }
    const page = await db.task.findMany({
      where: { AND: filters },
      select: { id: true, closedAt: true },
      orderBy: [{ closedAt: 'desc' }, { id: 'desc' }],
      take: ARCHIVE_PAGE_SIZE + 1,
    });
    const hasMore = page.length > ARCHIVE_PAGE_SIZE;
    const shown = page.slice(0, ARCHIVE_PAGE_SIZE);
    const last = shown[shown.length - 1];
    const tasks = await loadTaskList(db, shown.map((t) => t.id));
    return {
      tasks,
      next: hasMore && last?.closedAt ? { before: last.closedAt.toISOString(), beforeId: last.id } : null,
    };
  });
  return c.json(result);
});

tasksRouter.post('/', async (c) => {
  const { db, user } = c.var;
  const input = createTaskSchema.parse(await c.req.json());
  const category = input.category ?? 'general';
  const projectId = await resolveProjectId(
    db,
    user.id,
    input.projectId,
    input.domainName,
    category !== 'website_development'
  );

  // Only main admins pick a team; everyone else's tasks go to their own team.
  const team = isMainAdmin(user) ? (input.team ?? user.team) : user.team;
  const data: Prisma.TaskCreateInput = {
    title: input.title,
    status: input.status ?? 'new',
    priority: input.priority ?? 'medium',
    category,
    team,
    // Repeating tasks are a Finance Team feature.
    recurrence: team === 'finance' ? stringifyRecurrence(input.recurrence) : null,
    effortPoints: input.effortPoints ?? 5,
    dueDate: input.dueDate ? new Date(input.dueDate) : null,
    project: { connect: { id: projectId } },
    creator: { connect: { id: user.id } },
    locationIframe: parseLocationEmbed(input.locationIframe),
    ...buildMemberCreateData(input),
  };
  for (const field of TEXT_FIELDS) data[field] = input[field] ?? null;

  const task = await db.task.create({ data, include: taskInclude });
  if (task.status === 'done' || task.status === 'closed') {
    await awardTaskCompletionPoints(db, task.id);
  }
  c.executionCtx.waitUntil(notifyAssignees(db, c.env, task, resolveAssigneeIds(input) ?? [], user));
  return c.json({ task: await serializeOne(db, task) }, 201);
});

/** Every /:id route (including /:id itself) requires access to that task. */
tasksRouter.use('/:id/*', async (c, next) => {
  await assertTaskAccess(c.var.db, c.var.user, c.req.param('id')!);
  await next();
});
tasksRouter.route('/:id/comments', commentsRouter);
tasksRouter.route('/:id/attachments', taskAttachmentsRouter);

tasksRouter.get('/:id', async (c) => {
  const task = await withD1Retry(() => c.var.db.task.findUniqueOrThrow({
    where: { id: c.req.param('id') },
    include: {
      ...taskInclude,
      comments: {
        include: {
          author: { select: { id: true, name: true, email: true, avatarUrl: true } },
          attachments: { orderBy: { createdAt: 'asc' } },
        },
        orderBy: { createdAt: 'asc' },
      },
      // Files posted with a comment are shown on that comment, not here.
      attachments: {
        where: { commentId: null },
        include: { uploadedBy: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'desc' },
      },
    },
  }));
  return c.json({ task: await withD1Retry(() => serializeOne(c.var.db, task)) });
});

/** Anyone on a task may change these; everything else needs a main admin, the team admin, or the creator. */
const OPEN_FIELDS = new Set(['status', 'dueDate', 'assigneeId', 'assigneeIds', 'observerIds', 'participantIds']);

tasksRouter.patch('/:id', async (c) => {
  const { db, user } = c.var;
  const id = c.req.param('id');
  const input = updateTaskSchema.parse(await c.req.json());
  const existing = await db.task.findUniqueOrThrow({
    where: { id },
    include: { assignees: { select: { user_id: true } }, project: { select: { primaryDomain: true } } },
  });
  const canEdit = canEditTask(user, existing);
  if (!canEdit && Object.keys(input).some((key) => !OPEN_FIELDS.has(key))) {
    throw new AppError(403, 'Only an admin of this team or the task creator can edit this task', 'FORBIDDEN');
  }

  const data: Prisma.TaskUpdateInput = {
    ...buildMemberUpdateData(input),
    updatedBy: { connect: { id: user.id } },
  };
  if (input.title !== undefined) data.title = input.title;
  if (input.priority !== undefined) data.priority = input.priority;
  if (input.category !== undefined) data.category = input.category;
  if (input.team !== undefined && isMainAdmin(user)) data.team = input.team;
  const finalTeam = (data.team as typeof existing.team | undefined) ?? existing.team;
  if (input.recurrence !== undefined) {
    data.recurrence = finalTeam === 'finance' ? stringifyRecurrence(input.recurrence) : null;
  } else if (finalTeam !== 'finance' && existing.recurrence) {
    data.recurrence = null; // moved out of Finance: stop repeating
  }
  if (input.effortPoints !== undefined && canManageTeam(user, existing.team)) {
    data.effortPoints = input.effortPoints;
  }
  if (input.dueDate !== undefined) data.dueDate = input.dueDate ? new Date(input.dueDate) : null;
  if ('locationIframe' in input) data.locationIframe = parseLocationEmbed(input.locationIframe);
  for (const field of TEXT_FIELDS) {
    if (field in input) data[field] = input[field] ?? null;
  }
  if (input.projectId) {
    const projectId = await resolveProjectId(db, user.id, input.projectId, input.domainName);
    data.project = { connect: { id: projectId } };
  } else if (input.domainName) {
    // A new domain moves the task to that site's project (created if needed).
    const domain = normalizeDomain(input.domainName);
    if (domain && domain !== existing.project.primaryDomain) {
      data.project = { connect: { id: await resolveProjectId(db, user.id, null, domain) } };
    }
  }
  if (input.status !== undefined && input.status !== existing.status) {
    data.status = input.status;
    Object.assign(data, timestampsForStatusChange(existing.status, input.status, existing));
  }

  const task = await db.task.update({ where: { id }, data, include: taskInclude });
  if (task.status === 'done' || task.status === 'closed') {
    await awardTaskCompletionPoints(db, task.id);
  }

  const before = new Set(existing.assignees.map((a) => a.user_id));
  const added = (resolveAssigneeIds(input) ?? []).filter((uid) => !before.has(uid));
  c.executionCtx.waitUntil(notifyAssignees(db, c.env, task, added, user));
  return c.json({ task: await serializeOne(db, task) });
});

tasksRouter.patch('/:id/status', async (c) => {
  const { db, user } = c.var;
  const id = c.req.param('id');
  const { status } = statusSchema.parse(await c.req.json());
  const existing = await db.task.findUniqueOrThrow({ where: { id } });
  const task = await db.task.update({
    where: { id },
    data: {
      status,
      ...timestampsForStatusChange(existing.status, status, existing),
      updatedById: user.id,
    },
    include: taskInclude,
  });
  if (task.status === 'done' || task.status === 'closed') {
    await awardTaskCompletionPoints(db, task.id);
  }
  return c.json({ task: await serializeOne(db, task) });
});

tasksRouter.delete('/:id', async (c) => {
  await assertTaskDeleteAccess(c.var.db, c.var.user, c.req.param('id'));
  await c.var.db.task.delete({ where: { id: c.req.param('id') } });
  return c.json({ ok: true });
});
