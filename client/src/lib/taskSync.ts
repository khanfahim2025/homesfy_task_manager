import { api } from '../api/client';
import type { Task, User } from '../types';

/**
 * Keeps the board's task list in this browser and fetches only what changed.
 *
 * The first load on a device fetches the full board once; after that, opening
 * the app shows the saved list at once and asks the server only for tasks
 * changed since the last sync (a few rows instead of the whole list). A full
 * reload still happens once a day as a safety net, and whenever the person's
 * role or team changes.
 *
 * The saved list is kept per person and removed on sign-out.
 */

/** Bump to drop every saved list (e.g. when the task shape changes). */
const CACHE_VERSION = 1;
const KEY_PREFIX = 'taskmanager:taskCache:';
const FULL_REFRESH_MS = 24 * 60 * 60 * 1000;
/** Same as the server's CLOSED_VISIBLE_DAYS (server/src/lib/taskWindow.ts). */
export const CLOSED_VISIBLE_DAYS = 7;

interface TaskCache {
  v: number;
  /** Who and with what access the list was loaded; anything different starts over. */
  scope: string;
  cursor: number;
  fullAt: number;
  tasks: Task[];
}

type CacheUser = Pick<User, 'id' | 'role' | 'team'>;

function cacheKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

function scopeOf(user: CacheUser): string {
  return `${CACHE_VERSION}|${user.id}|${user.role}|${user.team}`;
}

/** Parsed copies, so each sync doesn't re-read and re-parse localStorage. */
const memory = new Map<string, TaskCache>();

function readCache(user: CacheUser): TaskCache | null {
  const scope = scopeOf(user);
  const held = memory.get(user.id);
  if (held?.scope === scope) return held;
  try {
    const raw = localStorage.getItem(cacheKey(user.id));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TaskCache;
    if (parsed.v !== CACHE_VERSION || parsed.scope !== scope || !Array.isArray(parsed.tasks)) return null;
    memory.set(user.id, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(user: CacheUser, cache: TaskCache): void {
  memory.set(user.id, cache);
  try {
    localStorage.setItem(cacheKey(user.id), JSON.stringify(cache));
  } catch {
    // Storage full or blocked: keep the copy in memory only.
    try {
      localStorage.removeItem(cacheKey(user.id));
    } catch {
      // ignore
    }
  }
}

/** Removes saved task lists: all of them, or all but `keepUserId`'s. */
export function clearTaskCaches(keepUserId?: string): void {
  for (const id of [...memory.keys()]) if (id !== keepUserId) memory.delete(id);
  try {
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(KEY_PREFIX) && key !== (keepUserId ? cacheKey(keepUserId) : null)) doomed.push(key);
    }
    for (const key of doomed) localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

/** The saved list for this person, if any (shown at once while syncing). */
export function cachedTasks(user: CacheUser): Task[] | undefined {
  return readCache(user)?.tasks;
}

function isOldClosed(task: Task, now: number): boolean {
  if (task.status !== 'closed' || !task.closedAt) return false;
  return Date.parse(task.closedAt) < now - CLOSED_VISIBLE_DAYS * 24 * 60 * 60 * 1000;
}

/** Board order, as the server sends it: newest first. */
function byBoardOrder(a: Task, b: Task): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * Brings the saved list up to date and returns it. `onChanged` gets the ids of
 * tasks that changed (so open task pages can refresh), or `null` after a full
 * reload, when any task may have changed.
 */
export async function syncTasks(
  user: CacheUser,
  onChanged?: (ids: string[] | null) => void
): Promise<Task[]> {
  const now = Date.now();
  const cache = readCache(user);

  if (cache && now - cache.fullAt < FULL_REFRESH_MS) {
    const res = await api.getTaskChanges(cache.cursor);
    if (!res.reset) {
      if (res.tasks.length === 0 && res.removed.length === 0) {
        if (res.cursor !== cache.cursor) writeCache(user, { ...cache, cursor: res.cursor });
        return cache.tasks;
      }
      const byId = new Map(cache.tasks.map((t) => [t.id, t]));
      for (const id of res.removed) byId.delete(id);
      for (const task of res.tasks) byId.set(task.id, task);
      const tasks = [...byId.values()].filter((t) => !isOldClosed(t, now)).sort(byBoardOrder);
      writeCache(user, { ...cache, cursor: res.cursor, tasks });
      onChanged?.([...res.removed, ...res.tasks.map((t) => t.id)]);
      return tasks;
    }
  }

  const full = await api.listTasksWithCursor();
  writeCache(user, { v: CACHE_VERSION, scope: scopeOf(user), cursor: full.cursor, fullAt: now, tasks: full.tasks });
  if (cache) onChanged?.(null);
  return full.tasks;
}
