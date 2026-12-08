import { useQuery, useQueryClient } from '@tanstack/react-query';
import { taskListKey } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { cachedTasks, syncTasks } from '../lib/taskSync';

/**
 * The board's task list: shown at once from this browser's saved copy, then
 * brought up to date with only the tasks that changed (see lib/taskSync).
 * The board and the notification bell share this one query.
 */
export function useTaskList() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useQuery({
    queryKey: taskListKey(user?.id),
    queryFn: () =>
      syncTasks(user!, (ids) => {
        // Refresh open task pages for the tasks that changed (all after a full reload).
        if (ids === null) void qc.invalidateQueries({ queryKey: ['task'] });
        else for (const id of ids) void qc.invalidateQueries({ queryKey: ['task', id] });
      }),
    enabled: Boolean(user),
    initialData: () => (user ? cachedTasks(user) : undefined),
    // The saved copy counts as out of date, so it is synced as soon as it's shown.
    initialDataUpdatedAt: 0,
  });
}
