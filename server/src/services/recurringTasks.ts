import { findAllInBatches } from '../lib/batches';
import { getDb } from '../lib/db';
import { indiaDay, matchesDay, parseRecurrence, sevenPmIndia } from '../lib/recurrence';
import { pushTasksVersion } from '../live';
import { notifyAssignees } from './taskService';
import type { Bindings } from '../types';

/**
 * Daily job (Cloudflare cron): for every task with a repeat rule that matches
 * today in India, make a fresh copy due at 7 PM today with the same people.
 * Each original records the day it last made a copy, so a re-run the same day
 * does nothing.
 */
export async function runRecurringTasks(env: Bindings, now: Date = new Date()): Promise<{ created: number }> {
  const db = getDb(env.DB);
  const today = indiaDay(now);
  // Copies start the day after the original was created.
  const startOfTodayIndia = new Date(`${today.iso}T00:00:00+05:30`);

  // In batches: more than ~100 rows with includes exceeds D1's parameter limit.
  const series = await findAllInBatches(({ skip, take }) => db.task.findMany({
    skip,
    take,
    orderBy: { id: 'asc' },
    where: {
      recurrence: { not: null },
      createdAt: { lt: startOfTodayIndia },
      OR: [{ recurrenceLastDate: null }, { recurrenceLastDate: { lt: today.iso } }],
    },
    include: {
      assignees: { select: { user_id: true } },
      observers: { select: { user_id: true } },
      participants: { select: { user_id: true } },
      creator: true,
    },
  }));

  let created = 0;
  for (const original of series) {
    const rule = parseRecurrence(original.recurrence);
    if (!rule || !matchesDay(rule, today)) continue;

    // Claim today first, so an overlapping run can't make a second copy.
    const claimed = await db.task.updateMany({
      where: {
        id: original.id,
        OR: [{ recurrenceLastDate: null }, { recurrenceLastDate: { lt: today.iso } }],
      },
      data: { recurrenceLastDate: today.iso },
    });
    if (claimed.count === 0) continue;

    const assigneeIds = original.assignees.map((r) => r.user_id);
    const copy = await db.task.create({
      data: {
        title: original.title,
        description: original.description,
        status: 'new',
        priority: original.priority,
        category: original.category,
        team: original.team,
        effortPoints: original.effortPoints,
        dueDate: sevenPmIndia(today.iso),
        projectId: original.projectId,
        creatorId: original.creatorId,
        assigneeId: assigneeIds[0] ?? null,
        recurrenceParentId: original.id,
        domainName: original.domainName,
        templateUrl: original.templateUrl,
        docFileLink: original.docFileLink,
        locationIframe: original.locationIframe,
        gtmHead: original.gtmHead,
        gtmBody: original.gtmBody,
        contentText: original.contentText,
        contentUrls: original.contentUrls,
        assignees: { create: assigneeIds.map((user_id) => ({ user_id })) },
        observers: { create: original.observers.map((r) => ({ user_id: r.user_id })) },
        participants: { create: original.participants.map((r) => ({ user_id: r.user_id })) },
      },
    });
    created++;
    try {
      await notifyAssignees(db, env, copy, assigneeIds, original.creator);
    } catch (err) {
      console.error('[recurring] notify failed', copy.id, err);
    }
  }

  if (created > 0) await pushTasksVersion(env);
  console.log(`[recurring] ${today.iso}: created ${created} task(s) from ${series.length} candidate(s)`);
  return { created };
}
