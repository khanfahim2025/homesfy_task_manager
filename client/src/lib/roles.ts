import type { Role, Task, User } from '../types';

export const ROLE_LABELS: Record<Role, string> = {
  super_admin: 'Main admin',
  admin: 'Team admin',
  manager: 'Manager',
  member: 'Member',
};

/** Main admins (Fahim, Zaheer): every team's tasks and all users. */
export function isMainAdmin(user: Pick<User, 'role'> | null | undefined): boolean {
  return user?.role === 'super_admin';
}

/** Can open the Team page: main admins (everyone) and team admins (their own team). */
export function canManagePeople(user: Pick<User, 'role'> | null | undefined): boolean {
  return user?.role === 'super_admin' || user?.role === 'admin';
}

/** Can edit every field of a task: main admin, that team's admin, or the creator. */
export function canEditTask(
  user: Pick<User, 'id' | 'role' | 'team'> | null | undefined,
  task: Pick<Task, 'team' | 'creatorId'>
): boolean {
  if (!user) return false;
  return isMainAdmin(user) || (user.role === 'admin' && user.team === task.team) || user.id === task.creatorId;
}
