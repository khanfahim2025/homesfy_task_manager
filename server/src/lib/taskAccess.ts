import type { Prisma, PrismaClient, User } from '../generated/prisma/client';
import { AppError } from './errors';

// Non-admins only see tasks they are part of; admins see everything.
export function memberTaskVisibilityWhere(user: User): Prisma.TaskWhereInput {
  return {
    OR: [
      { creatorId: user.id },
      { assigneeId: user.id },
      { assignees: { some: { user_id: user.id } } },
      { observers: { some: { user_id: user.id } } },
      { participants: { some: { user_id: user.id } } },
    ],
  };
}

/** Main admins (Fahim, Zaheer): every team's tasks, and all users. */
export function isMainAdmin(user: Pick<User, 'role'>): boolean {
  return user.role === 'super_admin';
}

/** Team admins: everything in their own team. */
export function isTeamAdmin(user: Pick<User, 'role'>): boolean {
  return user.role === 'admin';
}

/** Finance Team tasks are private to the Finance Team (main admins excepted). */
export function teamPrivacyWhere(user: User): Prisma.TaskWhereInput {
  return user.team === 'finance' ? {} : { team: { not: 'finance' } };
}

/**
 * Everything a user may see:
 * - main admin: every task;
 * - team admin: every task of their team, plus tasks they're on;
 * - everyone else: tasks they're on.
 * Other teams' private (Finance) tasks are hidden from all but main admins.
 */
export function taskVisibilityWhere(user: User): Prisma.TaskWhereInput {
  if (isMainAdmin(user)) return {};
  const privacy = teamPrivacyWhere(user);
  const own = isTeamAdmin(user)
    ? { OR: [{ team: user.team }, memberTaskVisibilityWhere(user)] }
    : memberTaskVisibilityWhere(user);
  return { AND: [privacy, own] };
}

/** Can edit any field of a task: main admin, the task's team admin, or its creator. */
export function canEditTask(user: User, task: { team: string; creatorId: string }): boolean {
  return isMainAdmin(user) || (isTeamAdmin(user) && task.team === user.team) || task.creatorId === user.id;
}

export function canManageTeam(user: User, team: string): boolean {
  return isMainAdmin(user) || ((user.role === 'admin' || user.role === 'manager') && user.team === team);
}

export async function assertTaskAccess(db: PrismaClient, user: User, taskId: string): Promise<void> {
  const where: Prisma.TaskWhereInput = { AND: [{ id: taskId }, taskVisibilityWhere(user)] };
  const task = await db.task.findFirst({ where, select: { id: true } });
  if (!task) throw new AppError(404, 'Task not found', 'NOT_FOUND');
}

export async function assertTaskDeleteAccess(db: PrismaClient, user: User, taskId: string): Promise<void> {
  const task = await db.task.findUniqueOrThrow({
    where: { id: taskId },
    select: { creatorId: true, team: true },
  });
  if (!canManageTeam(user, task.team) && task.creatorId !== user.id) {
    throw new AppError(403, 'You cannot delete this task', 'FORBIDDEN');
  }
}
