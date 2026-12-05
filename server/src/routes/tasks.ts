import { Hono } from 'hono';
import type { Prisma, User } from '../generated/prisma/client';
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
import { loadInChunks } from '../lib/batches';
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

tasksRouter.get('/points/leaderboard', async (c) => {
  const { team } = taskQuerySchema.pick({ team: true }).parse(c.req.query());
  return c.json({ leaderboard: await getLeaderboard(c.var.db, c.var.user, team) });
});

/**
 * Cheap change marker the client polls instead of re-fetching every task.
 * One row kept current by triggers (migration 0003); the list itself is still
 * filtered per user, so this counter reveals nothing about other people's tasks.
 */
tasksRouter.get('/version', async (c) => c.json({ version: await readTasksVersion(c.env.DB) }));

tasksRouter.get('/', async (c) => {
  const query = taskQuerySchema.parse(c.req.query());
  const where = buildTaskListWhere(c.var.user, query);
  const { db } = c.var;
  // One pass over the tasks table for the ids, in board order; then the rows with
  // their relations by primary key, in chunks that stay under D1's 100-parameter
  // limit (see lib/batches).
  const ids = (await db.task.findMany({
    where,
    select: { id: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })).map((t) => t.id);
  const tasks = await loadInChunks(ids, async (chunk) => {
    const [rows, counts] = await Promise.all([
      db.task.findMany({
        where: { id: { in: chunk } },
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
  return c.json({ tasks });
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
  const task = await c.var.db.task.findUniqueOrThrow({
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
  });
  return c.json({ task: await serializeOne(c.var.db, task) });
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
