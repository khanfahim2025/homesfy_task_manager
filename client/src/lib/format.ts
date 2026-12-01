import type { TaskCategory, TaskPriority, TaskStatus, Team, Recurrence } from '../types';

export const STATUS_LABELS: Record<TaskStatus, string> = {
  new: 'New',
  assigned: 'Assigned',
  accepted: 'Accepted',
  in_progress: 'In Progress',
  done: 'Done',
  closed: 'Closed',
};

export const STATUS_ORDER: TaskStatus[] = [
  'new',
  'assigned',
  'accepted',
  'in_progress',
  'done',
  'closed',
];

/** Kanban board columns (Accepted / In Progress replaced by Due). */
export type KanbanColumnId = 'new' | 'assigned' | 'due' | 'done' | 'closed';

export const KANBAN_COLUMN_ORDER: KanbanColumnId[] = [
  'new',
  'assigned',
  'due',
  'done',
  'closed',
];

export const KANBAN_COLUMN_LABELS: Record<KanbanColumnId, string> = {
  new: 'New',
  assigned: 'Assigned',
  due: 'Due',
  done: 'Done',
  closed: 'Closed',
};

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

export const CATEGORY_LABELS: Record<TaskCategory, string> = {
  general: 'General Task',
  mis: 'MIS Task',
  website_development: 'Website Development',
  creative: 'Creative',
  content_creation: 'Content Creation',
};

export function isWebsiteCategory(category: TaskCategory): boolean {
  return category === 'website_development';
}

export const TEAM_LABELS: Record<Team, string> = {
  tech: 'Tech Team',
  digital: 'Digital Team',
  creative: 'Creative Team',
  finance: 'Finance Team',
};

export const TEAM_ORDER: Team[] = ['tech', 'digital', 'creative', 'finance'];

export const TEAM_DESCRIPTIONS: Record<Team, string> = {
  tech: 'Product, website, QA, development',
  digital: 'Content, campaigns, marketing',
  creative: 'Design, banners, creatives',
  finance: 'Accounts, payments, invoices',
};

/** Card/badge colours, so each team is recognisable at a glance. */
export const TEAM_BADGE_STYLES: Record<Team, string> = {
  tech: 'bg-[#2fc6f6]/10 text-[#137fa8]',
  digital: 'bg-violet-500/10 text-violet-600 dark:text-violet-300',
  creative: 'bg-pink-500/10 text-pink-600 dark:text-pink-300',
  finance: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
};

/**
 * Finance Team board: columns by due date instead of status. Anything not due
 * today or tomorrow and not finished (past due, no due date, or later) sits in
 * Overdue, as the team asked.
 */
export type FinanceColumnId = 'overdue' | 'today' | 'tomorrow' | 'done';
export const FINANCE_COLUMN_ORDER: FinanceColumnId[] = ['overdue', 'today', 'tomorrow', 'done'];
export const FINANCE_COLUMN_LABELS: Record<FinanceColumnId, string> = {
  overdue: 'Overdue',
  today: 'Due today',
  tomorrow: 'Due tomorrow',
  done: 'Done',
};
export const FINANCE_COLUMN_COLORS: Record<FinanceColumnId, string> = {
  overdue: 'bg-rose-600',
  today: 'bg-amber-500',
  tomorrow: 'bg-[#1595c0]',
  done: 'bg-emerald-500',
};

function dayOffset(value: string): number {
  const due = new Date(value);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const dueDay = new Date(due);
  dueDay.setHours(0, 0, 0, 0);
  return Math.round((dueDay.getTime() - start.getTime()) / 86_400_000);
}

export function getFinanceColumn(task: { dueDate: string | null; status: TaskStatus }): FinanceColumnId {
  if (task.status === 'done' || task.status === 'closed') return 'done';
  if (!task.dueDate) return 'overdue';
  const offset = dayOffset(task.dueDate);
  if (offset === 0 && new Date(task.dueDate).getTime() >= Date.now()) return 'today';
  if (offset === 1) return 'tomorrow';
  return 'overdue';
}

/** Next day at 7 PM, the Finance Team's default due time. */
export function tomorrowAtSevenPm(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(19, 0, 0, 0);
  return d.toISOString();
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export { WEEKDAY_SHORT };

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export function describeRecurrence(rule: Recurrence | null | undefined): string | null {
  if (!rule) return null;
  if (rule.freq === 'daily') return 'Repeats every day';
  if (rule.freq === 'weekly') return `Repeats every ${[...rule.days].sort().map((d) => WEEKDAY_SHORT[d]).join(', ')}`;
  return `Repeats monthly on the ${ordinal(rule.day)}`;
}

export const STATUS_STYLES: Record<TaskStatus, string> = {
  new: 'bg-slate-100 text-slate-600',
  assigned: 'bg-[#2fc6f6]/10 text-[#137fa8] ring-1 ring-[#2fc6f6]/15',
  accepted: 'bg-[#2fc6f6]/10 text-[#137fa8] ring-1 ring-[#2fc6f6]/15',
  in_progress: 'bg-[#2fc6f6]/15 text-[#0f7698] ring-1 ring-[#2fc6f6]/20',
  done: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100',
  closed: 'bg-[#121826] text-white ring-1 ring-[#090d18]',
};

export const KANBAN_COLUMN_COLORS: Record<KanbanColumnId, string> = {
  new: 'bg-slate-500',
  assigned: 'bg-[#2fc6f6]',
  due: 'bg-[#1595c0]',
  done: 'bg-emerald-500',
  closed: 'bg-rose-600',
};

const AVATAR_COLORS = [
  'bg-violet-500',
  'bg-blue-500',
  'bg-emerald-500',
  'bg-amber-500',
  'bg-rose-500',
  'bg-cyan-500',
  'bg-indigo-500',
];

export function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

export function getAvatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

export const PRIORITY_STYLES: Record<TaskPriority, string> = {
  low: 'bg-slate-100 text-slate-600',
  medium: 'bg-[#2fc6f6]/10 text-[#137fa8]',
  high: 'bg-red-100 text-red-700',
};

/** Due date + time in 12-hour format. */
export function formatDueDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export interface DueDateTimeParts {
  date: string;
  hour12: string;
  minute: string;
  meridiem: 'AM' | 'PM';
}

export function parseDueDateTime(iso: string | null | undefined): DueDateTimeParts {
  const fallback: DueDateTimeParts = { date: '', hour12: '6', minute: '00', meridiem: 'PM' };
  if (!iso) return fallback;

  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback;

  let hours = d.getHours();
  const meridiem: 'AM' | 'PM' = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  if (hours === 0) hours = 12;

  return {
    date: toDateInputValue(iso),
    hour12: String(hours),
    minute: String(d.getMinutes()).padStart(2, '0'),
    meridiem,
  };
}

function to24Hour(hour12: number, meridiem: 'AM' | 'PM'): number {
  if (meridiem === 'AM') return hour12 === 12 ? 0 : hour12;
  return hour12 === 12 ? 12 : hour12 + 12;
}

export function dueDateTimeToIso(parts: DueDateTimeParts): string | null {
  if (!parts.date) return null;
  const hour = to24Hour(parseInt(parts.hour12, 10) || 12, parts.meridiem);
  const minute = parseInt(parts.minute, 10) || 0;
  const local = new Date(
    `${parts.date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`
  );
  return local.toISOString();
}

/** Turn domain or URL text into a clickable https link. */
export function domainToUrl(domain: string): string {
  const trimmed = domain.trim();
  if (!trimmed) return '#';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** YYYY-MM-DD for `<input type="date">` */
function toDateInputValue(value: string | null | undefined): string {
  if (!value) return '';
  return value.slice(0, 10);
}

export function isOverdue(task: { dueDate: string | null; status: TaskStatus }): boolean {
  if (!task.dueDate || task.status === 'done' || task.status === 'closed') return false;
  return new Date(task.dueDate).getTime() < Date.now();
}

/** Open tasks due today or already past due — shown in the Due kanban column. */
export function isDueTask(task: { dueDate: string | null; status: TaskStatus }): boolean {
  if (!task.dueDate || task.status === 'done' || task.status === 'closed') return false;
  const due = new Date(task.dueDate);
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  return due.getTime() <= endOfToday.getTime();
}

export function getKanbanColumn(task: { dueDate: string | null; status: TaskStatus }): KanbanColumnId {
  if (task.status === 'done') return 'done';
  if (task.status === 'closed') return 'closed';
  if (isDueTask(task)) return 'due';
  if (task.status === 'new') return 'new';
  return 'assigned';
}
