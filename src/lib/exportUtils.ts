import type { StatsRange, WorkspaceStats } from './analytics.ts';
import type { Todo, TodoPriority } from '../types/todo.ts';

function dateStamp(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function escapeCsvCell(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let text = String(raw);
  // Mitigate spreadsheet formula injection when opening CSV in Excel / Sheets
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportTodosAsCsv(todos: Todo[], scopeSuffix = 'tasks') {
  const headers = [
    'ID',
    'Title',
    'Description',
    'Completed',
    'Priority',
    'Recurrence',
    'Subtasks Done',
    'Subtasks Total',
    'Subtasks',
    'Tags',
    'Reference Links',
    'Due At',
    'Reminder At',
    'Created At',
    'Updated At',
  ];

  const rows = todos.map((t) => {
    const subDone = t.subtasks.filter((s) => s.completed).length;
    const subSummary = t.subtasks
      .map((s) => `${s.completed ? '[x]' : '[ ]'} ${s.title}`)
      .join(' | ');
    const tagSummary = t.tags.map((tag) => tag.name).join(', ');
    const linkSummary = t.links
      .map((l) => (l.label ? `${l.label} (${l.url})` : l.url))
      .join(' | ');

    return [
      t.id,
      t.title,
      t.description,
      t.completed ? 'true' : 'false',
      t.priority,
      t.recurrence ?? '',
      subDone,
      t.subtasks.length,
      subSummary,
      tagSummary,
      linkSummary,
      t.dueAt ?? '',
      t.reminderAt ?? '',
      t.insertedAt,
      t.updatedAt,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  const csv = `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
  triggerDownload(`todos-${scopeSuffix}-${dateStamp()}.csv`, csv, 'text/csv;charset=utf-8;');
}

export function exportTodosAsJson(todos: Todo[], scopeSuffix = 'tasks') {
  const payload = {
    exportedAt: new Date().toISOString(),
    count: todos.length,
    todos,
  };
  triggerDownload(
    `todos-${scopeSuffix}-${dateStamp()}.json`,
    JSON.stringify(payload, null, 2),
    'application/json;charset=utf-8;',
  );
}

export function exportAnalyticsAsCsv(
  stats: WorkspaceStats,
  range: StatsRange,
  priorityFilter: TodoPriority | 'all',
) {
  const headers = [
    'Date',
    'Full Date',
    'Created',
    'Completed',
    'Cumulative Created',
    'Cumulative Completed',
    'Completion Rate (%)',
  ];

  const rows = stats.timeline.map((pt) =>
    [
      pt.dateKey,
      pt.fullDate,
      pt.created,
      pt.completed,
      pt.cumulativeCreated,
      pt.cumulativeCompleted,
      pt.completionRate,
    ]
      .map(escapeCsvCell)
      .join(','),
  );

  const csv = `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
  triggerDownload(
    `todos-analytics-${range}-${priorityFilter}-${dateStamp()}.csv`,
    csv,
    'text/csv;charset=utf-8;',
  );
}

export function exportAnalyticsAsJson(
  stats: WorkspaceStats,
  range: StatsRange,
  priorityFilter: TodoPriority | 'all',
) {
  const payload = {
    exportedAt: new Date().toISOString(),
    scope: {
      range,
      priorityFilter,
    },
    summary: {
      totalTasks: stats.total,
      completedCount: stats.completedCount,
      activeCount: stats.activeCount,
      completionRatePercent: stats.completionRate,
      createdInRange: stats.createdInRange,
      completedInRange: stats.completedInRange,
      currentStreakDays: stats.currentStreakDays,
      avgResolutionHours: stats.avgResolutionHours,
      onTimeRatePercent: stats.onTimeRate,
      overdueCount: stats.overdueCount,
      upcomingCount: stats.upcomingCount,
    },
    priorityBreakdown: stats.priorityBreakdown,
    tagBreakdown: stats.tagBreakdown,
    statusDistribution: stats.statusDistribution,
    timeline: stats.timeline,
  };

  triggerDownload(
    `todos-analytics-${range}-${priorityFilter}-${dateStamp()}.json`,
    JSON.stringify(payload, null, 2),
    'application/json;charset=utf-8;',
  );
}
