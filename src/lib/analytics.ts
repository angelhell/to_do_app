import { PRIORITY_META, PRIORITY_ORDER } from './taskMeta.ts';
import type { TagColor, Todo, TodoPriority } from '../types/todo.ts';

export type StatsRange = '7d' | '14d' | '30d' | '90d' | 'all';
export type TrendChartMode = 'throughput' | 'rate';

export interface TimelinePoint {
  dateKey: string;
  label: string;
  fullDate: string;
  created: number;
  completed: number;
  cumulativeCreated: number;
  cumulativeCompleted: number;
  completionRate: number;
}

export interface PriorityBreakdownItem {
  priority: TodoPriority;
  label: string;
  completed: number;
  active: number;
  total: number;
  rate: number;
}

export interface TagBreakdownItem {
  name: string;
  color: TagColor;
  completed: number;
  active: number;
  total: number;
  rate: number;
}

export interface StatusSliceItem {
  key: 'completed' | 'onTrack' | 'upcoming' | 'overdue';
  label: string;
  value: number;
  percent: number;
  color: string;
}

export interface WorkspaceStats {
  total: number;
  completedCount: number;
  activeCount: number;
  completionRate: number;
  createdInRange: number;
  completedInRange: number;
  currentStreakDays: number;
  avgResolutionHours: number | null;
  dueTotal: number;
  onTimeRate: number | null;
  overdueCount: number;
  upcomingCount: number;
  timeline: TimelinePoint[];
  priorityBreakdown: PriorityBreakdownItem[];
  tagBreakdown: TagBreakdownItem[];
  statusDistribution: StatusSliceItem[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const UPCOMING_WINDOW_MS = 24 * 60 * 60 * 1000;

function toLocalDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function formatShortDay(date: Date, includeMonth: boolean): string {
  return new Intl.DateTimeFormat('en-US', {
    month: includeMonth ? 'short' : undefined,
    day: 'numeric',
    weekday: includeMonth ? undefined : 'short',
  }).format(date);
}

function formatFullDate(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

function getCompletionTimestamp(todo: Todo): number {
  const updatedMs = new Date(todo.updatedAt).getTime();
  if (!Number.isNaN(updatedMs)) return updatedMs;
  const insertedMs = new Date(todo.insertedAt).getTime();
  return Number.isNaN(insertedMs) ? Date.now() : insertedMs;
}

function computeStreakDays(completedDayKeys: Set<string>, nowDate: Date): number {
  const today = startOfLocalDay(nowDate);
  const todayKey = toLocalDayKey(today);
  const yesterday = new Date(today.getTime() - DAY_MS);
  const yesterdayKey = toLocalDayKey(yesterday);

  let cursor: Date | null = null;
  if (completedDayKeys.has(todayKey)) {
    cursor = today;
  } else if (completedDayKeys.has(yesterdayKey)) {
    cursor = yesterday;
  }

  if (!cursor) return 0;

  let streak = 0;
  while (completedDayKeys.has(toLocalDayKey(cursor))) {
    streak += 1;
    cursor = new Date(cursor.getTime() - DAY_MS);
  }
  return streak;
}

export function formatDurationCompact(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return '—';
  if (hours < 1) {
    const mins = Math.max(1, Math.round(hours * 60));
    return `${mins}m`;
  }
  if (hours < 48) {
    return `${hours.toFixed(1)}h`;
  }
  const days = hours / 24;
  return `${days.toFixed(1)}d`;
}

export function computeWorkspaceStats(
  todos: Todo[],
  range: StatsRange,
  priorityFilter: TodoPriority | 'all',
  nowMs: number,
  isDark: boolean,
): WorkspaceStats {
  const scoped =
    priorityFilter === 'all'
      ? todos
      : todos.filter((t) => t.priority === priorityFilter);

  const nowDate = new Date(nowMs);
  const todayStart = startOfLocalDay(nowDate);

  const rangeDaysMap: Record<Exclude<StatsRange, 'all'>, number> = {
    '7d': 7,
    '14d': 14,
    '30d': 30,
    '90d': 90,
  };

  let startDate: Date;
  if (range === 'all') {
    let earliestMs = todayStart.getTime() - 13 * DAY_MS;
    for (const todo of scoped) {
      const insMs = new Date(todo.insertedAt).getTime();
      if (!Number.isNaN(insMs) && insMs < earliestMs) {
        earliestMs = insMs;
      }
    }
    const candidateStart = startOfLocalDay(new Date(earliestMs));
    // Cap max daily buckets at 120 days so wide histories stay readable
    const maxStart = new Date(todayStart.getTime() - 119 * DAY_MS);
    startDate = candidateStart.getTime() < maxStart.getTime() ? maxStart : candidateStart;
  } else {
    const days = rangeDaysMap[range];
    startDate = new Date(todayStart.getTime() - (days - 1) * DAY_MS);
  }

  const startMs = startDate.getTime();
  const totalDays = Math.max(1, Math.round((todayStart.getTime() - startMs) / DAY_MS) + 1);

  const createdPerDay = new Map<string, number>();
  const completedPerDay = new Map<string, number>();
  const allCompletedDayKeys = new Set<string>();

  let preRangeCreated = 0;
  let preRangeCompleted = 0;
  let createdInRange = 0;
  let completedInRange = 0;

  let resolutionHoursSum = 0;
  let resolutionSamples = 0;

  let completedCount = 0;
  let overdueCount = 0;
  let upcomingCount = 0;
  let onTrackActiveCount = 0;

  let dueEvaluatedCount = 0;
  let onTimeCount = 0;

  const priorityBuckets = new Map<TodoPriority, { completed: number; active: number }>([
    ['urgent', { completed: 0, active: 0 }],
    ['high', { completed: 0, active: 0 }],
    ['medium', { completed: 0, active: 0 }],
    ['low', { completed: 0, active: 0 }],
  ]);

  const tagMap = new Map<
    string,
    { name: string; color: TagColor; completed: number; active: number }
  >();

  for (const todo of scoped) {
    const pBucket = priorityBuckets.get(todo.priority) ?? priorityBuckets.get('medium')!;
    if (todo.completed) {
      completedCount += 1;
      pBucket.completed += 1;
    } else {
      pBucket.active += 1;
    }

    for (const tag of todo.tags) {
      const key = tag.name.toLowerCase();
      const existing = tagMap.get(key);
      if (existing) {
        if (todo.completed) existing.completed += 1;
        else existing.active += 1;
      } else {
        tagMap.set(key, {
          name: tag.name,
          color: tag.color,
          completed: todo.completed ? 1 : 0,
          active: todo.completed ? 0 : 1,
        });
      }
    }

    // Status & deadline classification
    const dueMs = todo.dueAt ? new Date(todo.dueAt).getTime() : NaN;
    const hasValidDue = !Number.isNaN(dueMs);

    if (!todo.completed) {
      if (hasValidDue && dueMs < nowMs) {
        overdueCount += 1;
      } else if (hasValidDue && dueMs - nowMs <= UPCOMING_WINDOW_MS) {
        upcomingCount += 1;
      } else {
        onTrackActiveCount += 1;
      }
    }

    if (hasValidDue) {
      if (todo.completed) {
        dueEvaluatedCount += 1;
        const doneMs = getCompletionTimestamp(todo);
        if (doneMs <= dueMs) {
          onTimeCount += 1;
        }
      } else if (dueMs < nowMs) {
        dueEvaluatedCount += 1;
      }
    }

    // Timeline aggregation
    const insMs = new Date(todo.insertedAt).getTime();
    if (!Number.isNaN(insMs)) {
      if (insMs < startMs) {
        preRangeCreated += 1;
      } else if (insMs <= nowMs + DAY_MS) {
        const key = toLocalDayKey(new Date(insMs));
        createdPerDay.set(key, (createdPerDay.get(key) ?? 0) + 1);
        createdInRange += 1;
      }
    }

    if (todo.completed) {
      const doneMs = getCompletionTimestamp(todo);
      const doneDayKey = toLocalDayKey(new Date(doneMs));
      allCompletedDayKeys.add(doneDayKey);

      if (doneMs < startMs) {
        preRangeCompleted += 1;
      } else if (doneMs <= nowMs + DAY_MS) {
        completedPerDay.set(doneDayKey, (completedPerDay.get(doneDayKey) ?? 0) + 1);
        completedInRange += 1;
      }

      if (!Number.isNaN(insMs) && doneMs >= insMs) {
        resolutionHoursSum += (doneMs - insMs) / (60 * 60 * 1000);
        resolutionSamples += 1;
      }
    }
  }

  // Build continuous day buckets
  const timeline: TimelinePoint[] = [];
  let runningCreated = preRangeCreated;
  let runningCompleted = preRangeCompleted;
  const useMonthDayLabel = totalDays > 7;

  for (let i = 0; i < totalDays; i++) {
    const dayDate = new Date(startMs + i * DAY_MS);
    const key = toLocalDayKey(dayDate);
    const created = createdPerDay.get(key) ?? 0;
    const completed = completedPerDay.get(key) ?? 0;
    runningCreated += created;
    runningCompleted += completed;

    const denominator = Math.max(runningCreated, runningCompleted);
    const rate =
      denominator > 0
        ? Math.min(100, Math.round((runningCompleted / denominator) * 100))
        : 0;

    timeline.push({
      dateKey: key,
      label: formatShortDay(dayDate, useMonthDayLabel),
      fullDate: formatFullDate(dayDate),
      created,
      completed,
      cumulativeCreated: runningCreated,
      cumulativeCompleted: runningCompleted,
      completionRate: rate,
    });
  }

  const total = scoped.length;
  const activeCount = total - completedCount;
  const completionRate = total > 0 ? Math.round((completedCount / total) * 100) : 0;

  const priorityBreakdown: PriorityBreakdownItem[] = (
    Object.keys(PRIORITY_ORDER) as TodoPriority[]
  )
    .sort((a, b) => PRIORITY_ORDER[a] - PRIORITY_ORDER[b])
    .map((priority) => {
      const bucket = priorityBuckets.get(priority)!;
      const bucketTotal = bucket.completed + bucket.active;
      return {
        priority,
        label: PRIORITY_META[priority].label,
        completed: bucket.completed,
        active: bucket.active,
        total: bucketTotal,
        rate: bucketTotal > 0 ? Math.round((bucket.completed / bucketTotal) * 100) : 0,
      };
    });

  const tagBreakdown: TagBreakdownItem[] = Array.from(tagMap.values())
    .map((entry) => {
      const tagTotal = entry.completed + entry.active;
      return {
        ...entry,
        total: tagTotal,
        rate: tagTotal > 0 ? Math.round((entry.completed / tagTotal) * 100) : 0,
      };
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
    .slice(0, 8);

  const statusDistribution: StatusSliceItem[] = [
    {
      key: 'completed',
      label: 'Completed',
      value: completedCount,
      percent: total > 0 ? Math.round((completedCount / total) * 100) : 0,
      color: isDark ? '#34d399' : '#16a34a',
    },
    {
      key: 'onTrack',
      label: 'Active (On Track)',
      value: onTrackActiveCount,
      percent: total > 0 ? Math.round((onTrackActiveCount / total) * 100) : 0,
      color: isDark ? '#60a5fa' : '#2563eb',
    },
    {
      key: 'upcoming',
      label: 'Upcoming (24h)',
      value: upcomingCount,
      percent: total > 0 ? Math.round((upcomingCount / total) * 100) : 0,
      color: isDark ? '#fbbf24' : '#d97706',
    },
    {
      key: 'overdue',
      label: 'Overdue',
      value: overdueCount,
      percent: total > 0 ? Math.round((overdueCount / total) * 100) : 0,
      color: isDark ? '#f87171' : '#dc2626',
    },
  ];

  return {
    total,
    completedCount,
    activeCount,
    completionRate,
    createdInRange,
    completedInRange,
    currentStreakDays: computeStreakDays(allCompletedDayKeys, nowDate),
    avgResolutionHours:
      resolutionSamples > 0 ? resolutionHoursSum / resolutionSamples : null,
    dueTotal: dueEvaluatedCount,
    onTimeRate:
      dueEvaluatedCount > 0
        ? Math.round((onTimeCount / dueEvaluatedCount) * 100)
        : null,
    overdueCount,
    upcomingCount,
    timeline,
    priorityBreakdown,
    tagBreakdown,
    statusDistribution,
  };
}
