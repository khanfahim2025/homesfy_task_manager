import { parseRecurrence } from '../lib/recurrence';
import type { Prisma, PrismaClient, User } from '../generated/prisma/client';
import { AppError } from '../lib/errors';
import { domainToProjectName, normalizeDomain } from '../lib/domain';
import { mentionEmail, sendEmail, taskAssignedEmail } from '../lib/email';
import { mentionedUserIds, plainCommentText } from '../lib/mentions';
import type { Bindings } from '../types';

const userMemberSelect = {
  select: { id: true, name: true, email: true, avatarUrl: true },
} as const;

export const taskInclude = {
  project: true,
  assignee: userMemberSelect,
  creator: userMemberSelect,
  updatedBy: { select: { id: true, name: true } },
  assignees: { include: { users: userMemberSelect } },
  observers: { include: { users: userMemberSelect } },
  participants: { include: { users: userMemberSelect } },
  // No `_count` here: Prisma turns it into a GROUP BY over the whole comments and
  // attachments tables on every read. countsFor() counts just the tasks returned.
} satisfies Prisma.TaskInclude;

type TaskWithRelations = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;
type TaskCounts = { comments: number; attachments: number };

/**
 * Comment and attachment counts for the given tasks, read through the task_id
 * indexes. Pass at most ~90 ids per call (D1 allows 100 bound parameters).
 */
export async function countsFor(db: PrismaClient, taskIds: string[]): Promise<Map<string, TaskCounts>> {
  const counts = new Map<string, TaskCounts>(taskIds.map((id) => [id, { comments: 0, attachments: 0 }]));
  if (taskIds.length === 0) return counts;
  const [comments, attachments] = await Promise.all([
    db.comment.groupBy({ by: ['taskId'], where: { taskId: { in: taskIds } }, _count: { _all: true } }),
    db.attachment.groupBy({ by: ['taskId'], where: { taskId: { in: taskIds } }, _count: { _all: true } }),
  ]);
  for (const row of comments) counts.get(row.taskId)!.comments = row._count._all;
  for (const row of attachments) counts.get(row.taskId)!.attachments = row._count._all;
  return counts;
}

/** Works on a full task or a list row (which leaves out some long text, see TASK_LIST_OMIT). */
export function serializeTask<
  T extends Pick<TaskWithRelations, 'assignees' | 'observers' | 'participants' | 'recurrence'>,
>(task: T, counts: TaskCounts) {
  const { assignees, observers, participants, recurrence, ...rest } = task;
  return {
    ...rest,
    _count: counts,
    recurrence: parseRecurrence(recurrence),
    assignees: assignees.map((row) => row.users),
    observers: observers.map((row) => row.users),
    participants: participants.map((row) => row.users),
  };
}

/** serializeTask for one task, with its counts. */
export async function serializeOne<T extends TaskWithRelations>(db: PrismaClient, task: T) {
  const counts = await countsFor(db, [task.id]);
  return serializeTask(task, counts.get(task.id)!);
}

interface MemberInput {
  assigneeIds?: string[];
  assigneeId?: string | null;
  observerIds?: string[];
  participantIds?: string[];
}

function rows(ids: string[]) {
  return [...new Set(ids)].map((user_id) => ({ user_id }));
}

function sync(ids: string[]) {
  return { deleteMany: {}, create: rows(ids) };
}

/** The explicit assignee list wins; the legacy single assigneeId is a fallback. */
export function resolveAssigneeIds(input: MemberInput): string[] | undefined {
  if (input.assigneeIds !== undefined) return input.assigneeIds;
  if (input.assigneeId !== undefined) return input.assigneeId ? [input.assigneeId] : [];
  return undefined;
}

export function buildMemberCreateData(input: MemberInput) {
  const assigneeIds = resolveAssigneeIds(input) ?? [];
  const data: Pick<Prisma.TaskCreateInput, 'assignees' | 'assignee' | 'observers' | 'participants'> = {};
  if (assigneeIds.length > 0) {
    data.assignees = { create: rows(assigneeIds) };
    data.assignee = { connect: { id: assigneeIds[0] } };
  }
  if (input.observerIds?.length) data.observers = { create: rows(input.observerIds) };
  if (input.participantIds?.length) data.participants = { create: rows(input.participantIds) };
  return data;
}

export function buildMemberUpdateData(input: MemberInput): Prisma.TaskUpdateInput {
  const data: Prisma.TaskUpdateInput = {};
  const assigneeIds = resolveAssigneeIds(input);
  if (assigneeIds !== undefined) {
    data.assignees = sync(assigneeIds);
    data.assignee = assigneeIds[0] ? { connect: { id: assigneeIds[0] } } : { disconnect: true };
  }
  if (input.observerIds !== undefined) data.observers = sync(input.observerIds);
  if (input.participantIds !== undefined) data.participants = sync(input.participantIds);
  return data;
}

/**
 * Tasks require a project: use the explicit one, otherwise find-or-create one
 * from the domain, otherwise (when allowed) the shared "General" project.
 */
export async function resolveProjectId(
  db: PrismaClient,
  creatorId: string,
  projectId: string | null | undefined,
  domainName: string | null | undefined,
  allowGeneralFallback = false
): Promise<string> {
  if (projectId) {
    const project = await db.project.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!project) throw new AppError(400, 'Selected project does not exist', 'BAD_PROJECT');
    return project.id;
  }

  const domain = domainName ? normalizeDomain(domainName) : '';
  if (domain) {
    const existing = await db.project.findFirst({ where: { primaryDomain: domain }, select: { id: true } });
    if (existing) return existing.id;
    const created = await db.project.create({
      data: { name: domainToProjectName(domain), primaryDomain: domain, createdById: creatorId },
    });
    return created.id;
  }

  if (!allowGeneralFallback) {
    throw new AppError(400, 'A project or domain is required', 'PROJECT_REQUIRED');
  }
  const general = await db.project.findFirst({ where: { projectCode: 'GENERAL' }, select: { id: true } });
  if (general) return general.id;
  const created = await db.project.create({
    data: { name: 'General', projectCode: 'GENERAL', createdById: creatorId },
  });
  return created.id;
}

/**
 * S3 folder for a task's attachments: its website domain (normalized, e.g.
 * `the-world-worli.com`), so all tasks for one site share a folder; tasks
 * without a domain use `general`.
 */
export async function attachmentFolder(db: PrismaClient, taskId: string): Promise<string> {
  const task = await db.task.findUniqueOrThrow({
    where: { id: taskId },
    select: { domainName: true, project: { select: { primaryDomain: true } } },
  });
  const domain = task.project.primaryDomain ?? (task.domainName ? normalizeDomain(task.domainName) : '');
  return /^[a-z0-9][a-z0-9.-]{0,252}$/.test(domain) ? domain : 'general';
}

/** Bumps updatedAt so clients polling /tasks/version notice comment/attachment changes. */
export async function touchTask(db: PrismaClient, taskId: string, userId: string): Promise<void> {
  await db.task.update({
    where: { id: taskId },
    data: { updatedAt: new Date(), updatedById: userId },
    select: { id: true },
  });
}

/** Emails users newly assigned to a task (never the person who assigned them). */
export async function notifyAssignees(
  db: PrismaClient,
  env: Bindings,
  task: { id: string; title: string; dueDate: Date | null },
  userIds: string[],
  actor: User
): Promise<void> {
  const ids = userIds.filter((id) => id !== actor.id);
  if (ids.length === 0) return;
  const users = await db.user.findMany({
    where: { id: { in: ids }, isActive: true },
    select: { email: true },
  });
  const url = `${env.APP_URL.replace(/\/$/, '')}/tasks/${task.id}`;
  await Promise.all(
    users.map((u) =>
      sendEmail(env, {
        to: u.email,
        subject: `New task: ${task.title}`,
        html: taskAssignedEmail(task, actor.name, url),
      })
    )
  );
}

/**
 * Handles @tags in a new comment: tagged people who aren't on the task yet become
 * participants (so they can open it), and everyone tagged gets an email.
 */
export async function handleMentions(
  db: PrismaClient,
  env: Bindings,
  taskId: string,
  body: string,
  actor: User
): Promise<{ notify: () => Promise<void> }> {
  const ids = mentionedUserIds(body).filter((id) => id !== actor.id);
  const none = { notify: async () => {} };
  if (ids.length === 0) return none;

  const [users, task] = await Promise.all([
    db.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true, email: true } }),
    db.task.findUniqueOrThrow({
      where: { id: taskId },
      select: {
        title: true,
        creatorId: true,
        assigneeId: true,
        assignees: { select: { user_id: true } },
        observers: { select: { user_id: true } },
        participants: { select: { user_id: true } },
      },
    }),
  ]);
  if (users.length === 0) return none;

  const involved = new Set([
    task.creatorId,
    task.assigneeId,
    ...task.assignees.map((r) => r.user_id),
    ...task.observers.map((r) => r.user_id),
    ...task.participants.map((r) => r.user_id),
  ]);
  const toAdd = users.filter((u) => !involved.has(u.id));
  if (toAdd.length > 0) {
    await db.task_participants.createMany({
      data: toAdd.map((u) => ({ task_id: taskId, user_id: u.id })),
    });
  }

  const url = `${env.APP_URL.replace(/\/$/, '')}/tasks/${taskId}`;
  const html = mentionEmail(task.title, actor.name, plainCommentText(body), url);
  return {
    notify: async () => {
      await Promise.all(
        users.map((u) =>
          sendEmail(env, { to: u.email, subject: `${actor.name} mentioned you on: ${task.title}`, html })
        )
      );
    },
  };
}
