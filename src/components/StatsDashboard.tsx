import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight, Download, Plus, RefreshCw } from 'lucide-react';
import {
  computeWorkspaceStats,
  formatDurationCompact,
  type StatsRange,
  type TrendChartMode,
} from '../lib/analytics.ts';
import { exportAnalyticsAsCsv, exportAnalyticsAsJson } from '../lib/exportUtils.ts';
import { getTagStyle, PRIORITY_META } from '../lib/taskMeta.ts';
import type { ThemeMode, Todo, TodoFilter, TodoPriority } from '../types/todo.ts';

interface StatsDashboardProps {
  todos: Todo[];
  loading: boolean;
  refreshing: boolean;
  nowMs: number;
  theme: ThemeMode;
  onRefresh: () => void;
  onCreateFirstTask: () => void;
  onNavigateWorkspace: (options: { filter?: TodoFilter; tag?: string | null }) => void;
}

interface CustomTooltipPayloadItem {
  name?: string;
  value?: number | string;
  color?: string;
  dataKey?: string | number;
  payload?: Record<string, unknown>;
}

interface ChartTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<CustomTooltipPayloadItem>;
  label?: string | number;
  suffix?: string;
}

const RANGE_OPTIONS: { key: StatsRange; label: string }[] = [
  { key: '7d', label: '7D' },
  { key: '14d', label: '14D' },
  { key: '30d', label: '30D' },
  { key: '90d', label: '90D' },
  { key: 'all', label: 'All' },
];

function ChartTooltip({ active, payload, label, suffix = '' }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  const firstPayload = payload[0]?.payload;
  const headerLabel =
    typeof firstPayload?.fullDate === 'string'
      ? firstPayload.fullDate
      : label !== undefined
        ? String(label)
        : '';

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 shadow-sm text-xs">
      {headerLabel && (
        <div className="font-medium text-slate-900 dark:text-slate-100 mb-1.5">
          {headerLabel}
        </div>
      )}
      <div className="space-y-1">
        {payload.map((entry, idx) => (
          <div key={`${entry.name ?? idx}`} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: entry.color || '#2563eb' }}
              />
              <span>{entry.name}</span>
            </span>
            <span className="font-mono font-medium text-slate-900 dark:text-slate-100 tabular-nums">
              {entry.value}
              {suffix}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export const StatsDashboard: React.FC<StatsDashboardProps> = ({
  todos,
  loading,
  refreshing,
  nowMs,
  theme,
  onRefresh,
  onCreateFirstTask,
  onNavigateWorkspace,
}) => {
  const [range, setRange] = useState<StatsRange>('14d');
  const [priorityFilter, setPriorityFilter] = useState<TodoPriority | 'all'>('all');
  const [trendMode, setTrendMode] = useState<TrendChartMode>('throughput');

  const isDark = theme === 'dark';

  const stats = useMemo(
    () => computeWorkspaceStats(todos, range, priorityFilter, nowMs, isDark),
    [todos, range, priorityFilter, nowMs, isDark],
  );

  const axisStroke = isDark ? '#94a3b8' : '#64748b';
  const gridStroke = isDark ? '#1e293b' : '#e2e8f0';
  const completedColor = isDark ? '#34d399' : '#16a34a';
  const createdColor = isDark ? '#60a5fa' : '#2563eb';
  const remainingColor = isDark ? '#334155' : '#cbd5e1';

  const nonZeroStatusSlices = useMemo(
    () => stats.statusDistribution.filter((item) => item.value > 0),
    [stats.statusDistribution],
  );

  if (loading && todos.length === 0) {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="h-6 w-52 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
            <div className="h-3.5 w-80 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
          </div>
          <div className="h-9 w-64 bg-slate-200 dark:bg-slate-800 rounded-lg animate-pulse" />
        </div>
        <div className="h-24 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
        <div className="h-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="h-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
          <div className="h-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (todos.length === 0) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-6 py-16 text-center">
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          No task activity recorded yet
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 max-w-md mx-auto">
          Create and complete tasks in the workspace to populate completion rates, daily throughput trends, and priority breakdowns.
        </p>
        <button
          type="button"
          onClick={onCreateFirstTask}
          className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-slate-900 dark:bg-blue-600 rounded-lg hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors"
        >
          <Plus className="w-4 h-4" />
          Create First Task
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Range Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Productivity & Completion Analytics
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Live metrics computed from persisted PostgreSQL tasks and synchronized WebSocket updates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
            role="group"
            aria-label="Time window"
          >
            {RANGE_OPTIONS.map((opt) => {
              const active = range === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setRange(opt.key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <select
            aria-label="Filter analytics by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as TodoPriority | 'all')}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="all">All Priorities</option>
            <option value="urgent">Urgent Only</option>
            <option value="high">High Only</option>
            <option value="medium">Medium Only</option>
            <option value="low">Low Only</option>
          </select>

          <button
            type="button"
            onClick={() => exportAnalyticsAsCsv(stats, range, priorityFilter)}
            disabled={stats.total === 0}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>

          <button
            type="button"
            onClick={() => exportAnalyticsAsJson(stats, range, priorityFilter)}
            disabled={stats.total === 0}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            JSON
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Sync
          </button>
        </div>
      </div>

      {stats.total === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            No tasks match the selected {PRIORITY_META[priorityFilter as TodoPriority]?.label} priority filter.
          </p>
          <button
            type="button"
            onClick={() => setPriorityFilter('all')}
            className="mt-3 px-3.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline"
          >
            Reset Priority Filter
          </button>
        </div>
      ) : (
        <>
          {/* Single-Elevation 4-Column KPI Summary Strip */}
          <section
            aria-label="Summary metrics"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800"
          >
            <div className="px-5 py-4">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Overall Completion Rate
              </div>
              <div className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums font-mono">
                {stats.completionRate}%
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {stats.completedCount} done · {stats.activeCount} remaining
              </div>
            </div>

            <div className="px-5 py-4">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Activity ({range === 'all' ? 'Full Window' : `Last ${range.toUpperCase()}`})
              </div>
              <div className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums font-mono">
                {stats.completedInRange}
                <span className="text-sm font-normal text-slate-500 dark:text-slate-400">
                  {' '}
                  / {stats.createdInRange}
                </span>
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Completed vs. created in period
              </div>
            </div>

            <div className="px-5 py-4">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Completion Streak & Speed
              </div>
              <div className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums font-mono">
                {stats.currentStreakDays}d
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Avg turnaround {formatDurationCompact(stats.avgResolutionHours)}
              </div>
            </div>

            <div className="px-5 py-4">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Deadline Health
              </div>
              <div className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums font-mono">
                {stats.onTimeRate !== null ? `${stats.onTimeRate}%` : '—'}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {stats.dueTotal > 0 ? (
                  <>
                    <span
                      className={
                        stats.overdueCount > 0
                          ? 'text-red-600 dark:text-red-400 font-medium'
                          : undefined
                      }
                    >
                      {stats.overdueCount} overdue
                    </span>
                    {' · '}
                    <span>{stats.upcomingCount} due 24h</span>
                  </>
                ) : (
                  'No tasks with due dates'
                )}
              </div>
            </div>
          </section>

          {/* Primary Chart: Productivity Trends & Completion Rate Over Time */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {trendMode === 'throughput'
                    ? 'Daily Productivity Throughput'
                    : 'Cumulative Completion Rate Over Time'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {trendMode === 'throughput'
                    ? 'Daily tasks created vs. completed across the selected timeline.'
                    : 'Running completion ratio (%) across all tasks accumulated through each day.'}
                </p>
              </div>

              <div
                className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg"
                role="group"
                aria-label="Trend view mode"
              >
                <button
                  type="button"
                  onClick={() => setTrendMode('throughput')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    trendMode === 'throughput'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Created vs Done
                </button>
                <button
                  type="button"
                  onClick={() => setTrendMode('rate')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    trendMode === 'rate'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Completion Rate %
                </button>
              </div>
            </div>

            <div className="w-full h-[290px]">
              <ResponsiveContainer width="100%" height="100%">
                {trendMode === 'throughput' ? (
                  <AreaChart
                    data={stats.timeline}
                    margin={{ top: 10, right: 12, left: -16, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="gradCompleted" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={completedColor} stopOpacity={0.26} />
                        <stop offset="95%" stopColor={completedColor} stopOpacity={0.0} />
                      </linearGradient>
                      <linearGradient id="gradCreated" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={createdColor} stopOpacity={0.22} />
                        <stop offset="95%" stopColor={createdColor} stopOpacity={0.0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis
                      dataKey="label"
                      stroke={axisStroke}
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={22}
                    />
                    <YAxis
                      stroke={axisStroke}
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip content={<ChartTooltip />} />
                    <Area
                      type="monotone"
                      dataKey="created"
                      name="Created"
                      stroke={createdColor}
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#gradCreated)"
                    />
                    <Area
                      type="monotone"
                      dataKey="completed"
                      name="Completed"
                      stroke={completedColor}
                      strokeWidth={2.25}
                      fillOpacity={1}
                      fill="url(#gradCompleted)"
                    />
                  </AreaChart>
                ) : (
                  <AreaChart
                    data={stats.timeline}
                    margin={{ top: 10, right: 12, left: -12, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="gradRate" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={completedColor} stopOpacity={0.28} />
                        <stop offset="95%" stopColor={completedColor} stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis
                      dataKey="label"
                      stroke={axisStroke}
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={22}
                    />
                    <YAxis
                      stroke={axisStroke}
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                      domain={[0, 100]}
                      tickFormatter={(v) => `${v}%`}
                    />
                    <Tooltip content={<ChartTooltip suffix="%" />} />
                    <Area
                      type="monotone"
                      dataKey="completionRate"
                      name="Completion Rate"
                      stroke={completedColor}
                      strokeWidth={2.25}
                      fillOpacity={1}
                      fill="url(#gradRate)"
                    />
                  </AreaChart>
                )}
              </ResponsiveContainer>
            </div>

            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
              {trendMode === 'throughput' ? (
                <div className="flex items-center gap-4">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-xs"
                      style={{ backgroundColor: createdColor }}
                    />
                    Created tasks
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-xs"
                      style={{ backgroundColor: completedColor }}
                    />
                    Completed tasks
                  </span>
                </div>
              ) : (
                <span>
                  Tracks cumulative completed ratio across {stats.timeline.length} days
                </span>
              )}
              <span className="tabular-nums">
                End-of-period rate: {stats.completionRate}%
              </span>
            </div>
          </section>

          {/* 2-Column Analytical Split */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
            {/* Priority Completion Breakdown */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col">
              <div className="mb-4">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Completion Rate by Priority
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Completed vs. remaining workload across urgency tiers.
                </p>
              </div>

              <div className="w-full h-[220px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={stats.priorityBreakdown}
                    margin={{ top: 6, right: 8, left: -18, bottom: 0 }}
                    barSize={28}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis
                      dataKey="label"
                      stroke={axisStroke}
                      fontSize={12}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      stroke={axisStroke}
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip content={<ChartTooltip />} />
                    <Bar
                      dataKey="completed"
                      name="Completed"
                      stackId="priority"
                      fill={completedColor}
                      radius={[0, 0, 0, 0]}
                    />
                    <Bar
                      dataKey="active"
                      name="Remaining"
                      stackId="priority"
                      fill={remainingColor}
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-4 gap-2 text-center">
                {stats.priorityBreakdown.map((item) => (
                  <div key={item.priority} className="py-1">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {item.label}
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums font-mono mt-0.5">
                      {item.total > 0 ? `${item.rate}%` : '—'}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {item.completed}/{item.total}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Status & Deadline Distribution Donut */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col">
              <div className="mb-4">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Status & Deadline Distribution
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Click any category below to filter matching tasks in the workspace.
                </p>
              </div>

              <div className="flex-1 grid grid-cols-1 sm:grid-cols-[200px_1fr] gap-4 items-center">
                <div className="relative h-[200px] w-full mx-auto">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={nonZeroStatusSlices}
                        dataKey="value"
                        nameKey="label"
                        cx="50%"
                        cy="50%"
                        innerRadius={56}
                        outerRadius={80}
                        paddingAngle={nonZeroStatusSlices.length > 1 ? 3 : 0}
                        stroke="none"
                      >
                        {nonZeroStatusSlices.map((entry) => (
                          <Cell key={entry.key} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip content={<ChartTooltip />} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums font-mono">
                      {stats.completionRate}%
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Done
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {stats.statusDistribution.map((slice) => {
                    const targetFilter: TodoFilter =
                      slice.key === 'completed'
                        ? 'completed'
                        : slice.key === 'upcoming'
                          ? 'upcoming'
                          : slice.key === 'overdue'
                            ? 'overdue'
                            : 'active';

                    return (
                      <button
                        key={slice.key}
                        type="button"
                        onClick={() => onNavigateWorkspace({ filter: targetFilter, tag: null })}
                        className="w-full flex items-center justify-between gap-3 py-2.5 px-2 -mx-2 rounded-lg text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors group"
                      >
                        <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: slice.color }}
                          />
                          <span>{slice.label}</span>
                        </span>
                        <span className="inline-flex items-center gap-2 text-xs tabular-nums">
                          <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                            {slice.value}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400 w-9 text-right">
                            {slice.percent}%
                          </span>
                          <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          </div>

          {/* Tag Breakdown Section */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Tag Completion & Workload
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Top color-coded categories ordered by task count. Select a tag to inspect its tasks.
                </p>
              </div>
            </div>

            {stats.tagBreakdown.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No tags assigned to tasks in this scope yet. Add tags when creating or editing tasks to compare completion velocity across labels.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-6 items-center">
                <div className="w-full h-[230px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={stats.tagBreakdown}
                      layout="vertical"
                      margin={{ top: 4, right: 16, left: 8, bottom: 0 }}
                      barSize={16}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} horizontal={false} />
                      <XAxis
                        type="number"
                        stroke={axisStroke}
                        fontSize={11}
                        tickLine={false}
                        axisLine={false}
                        allowDecimals={false}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        stroke={axisStroke}
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                        width={96}
                      />
                      <Tooltip content={<ChartTooltip />} />
                      <Bar
                        dataKey="completed"
                        name="Completed"
                        stackId="tags"
                        fill={completedColor}
                      />
                      <Bar
                        dataKey="active"
                        name="Remaining"
                        stackId="tags"
                        fill={remainingColor}
                        radius={[0, 4, 4, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {stats.tagBreakdown.map((tagItem) => {
                    const style = getTagStyle(tagItem.color);
                    return (
                      <button
                        key={tagItem.name}
                        type="button"
                        onClick={() =>
                          onNavigateWorkspace({ filter: 'all', tag: tagItem.name })
                        }
                        className="w-full flex items-center justify-between gap-3 py-2 px-2 -mx-2 rounded-lg text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors group"
                      >
                        <span className="inline-flex items-center gap-2 min-w-0 text-xs font-medium text-slate-800 dark:text-slate-200">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${style.swatchClass}`} />
                          <span className="truncate">{tagItem.name}</span>
                        </span>
                        <span className="inline-flex items-center gap-3 text-xs tabular-nums shrink-0">
                          <span className="text-slate-500 dark:text-slate-400">
                            {tagItem.completed}/{tagItem.total} done
                          </span>
                          <span className="font-mono font-medium text-slate-900 dark:text-slate-100 w-9 text-right">
                            {tagItem.rate}%
                          </span>
                          <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
