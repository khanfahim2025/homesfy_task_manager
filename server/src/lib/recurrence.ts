import { z } from 'zod';

/**
 * Repeat rules for Finance Team tasks. The original task holds the rule; once a
 * day a job makes a fresh copy on each matching day, due at 7 PM India time.
 */
export const recurrenceSchema = z.discriminatedUnion('freq', [
  z.object({ freq: z.literal('daily') }),
  /** days: 0 = Sunday … 6 = Saturday */
  z.object({ freq: z.literal('weekly'), days: z.array(z.number().int().min(0).max(6)).min(1).max(7) }),
  /** day: 1–31; months with fewer days use their last day. */
  z.object({ freq: z.literal('monthly'), day: z.number().int().min(1).max(31) }),
]);

export type Recurrence = z.infer<typeof recurrenceSchema>;

export function parseRecurrence(value: string | null | undefined): Recurrence | null {
  if (!value) return null;
  try {
    const parsed = recurrenceSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function stringifyRecurrence(rule: Recurrence | null | undefined): string | null {
  if (!rule) return null;
  if (rule.freq === 'weekly') return JSON.stringify({ freq: 'weekly', days: [...new Set(rule.days)].sort() });
  return JSON.stringify(rule);
}

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** Calendar day in India: { iso: 'YYYY-MM-DD', weekday 0–6, day 1–31, daysInMonth }. */
export function indiaDay(now: Date = new Date()) {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth();
  return {
    iso: ist.toISOString().slice(0, 10),
    weekday: ist.getUTCDay(),
    day: ist.getUTCDate(),
    daysInMonth: new Date(Date.UTC(y, m + 1, 0)).getUTCDate(),
  };
}

/** 7 PM India time on the given India calendar day. */
export function sevenPmIndia(isoDay: string): Date {
  return new Date(`${isoDay}T19:00:00+05:30`);
}

export function matchesDay(rule: Recurrence, day: ReturnType<typeof indiaDay>): boolean {
  if (rule.freq === 'daily') return true;
  if (rule.freq === 'weekly') return rule.days.includes(day.weekday);
  return day.day === Math.min(rule.day, day.daysInMonth);
}
