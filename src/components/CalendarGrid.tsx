import React, { useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Plus,
} from 'lucide-react';
import { PRIORITY_META } from '../lib/taskMeta.ts';
import type { Todo } from '../types/todo.ts';

interface CalendarGridProps {
  todos: Todo[];
  onSelectTodo: (todo: Todo) => void;
  onToggleCompleted: (todo: Todo) => void;
  onCreateTaskWithDate: (dateIso: string) => void;
  onRefresh: () => void;
}

function startOfWeek(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1); // Monday start
  return new Date(d.setDate(diff));
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function isSameDay(d1: Date, d2: Date): boolean {
  return (
    d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate()
  );
}

export const CalendarGrid: React.FC<CalendarGridProps> = ({
  todos,
  onSelectTodo,
  onToggleCompleted,
  onCreateTaskWithDate,
  onRefresh,
}) => {
  const [currentWeekStart, setCurrentWeekStart] = useState<Date>(() => startOfWeek(new Date()));

  const weekDays = useMemo(() => {
    const days: Date[] = [];
    for (let i = 0; i < 7; i++) {
      days.push(addDays(currentWeekStart, i));
    }
    return days;
  }, [currentWeekStart]);

  const handlePrevWeek = () => {
    setCurrentWeekStart((prev) => addDays(prev, -7));
  };

  const handleNextWeek = () => {
    setCurrentWeekStart((prev) => addDays(prev, 7));
  };

  const handleToday = () => {
    setCurrentWeekStart(startOfWeek(new Date()));
  };

  const formattedWeekRange = useMemo(() => {
    const start = weekDays[0];
    const end = weekDays[6];
    const startStr = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(start);
    const endStr = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(end);
    return `${startStr} – ${endStr}`;
  }, [weekDays]);

  const tasksByDay = useMemo(() => {
    const map = new Map<string, Todo[]>();
    const unscheduled: Todo[] = [];

    for (const day of weekDays) {
      map.set(day.toDateString(), []);
    }

    for (const todo of todos) {
      if (!todo.dueAt) {
        unscheduled.push(todo);
        continue;
      }
      const dueDate = new Date(todo.dueAt);
      if (Number.isNaN(dueDate.getTime())) {
        unscheduled.push(todo);
        continue;
      }

      let matched = false;
      for (const day of weekDays) {
        if (isSameDay(dueDate, day)) {
          const list = map.get(day.toDateString()) || [];
          list.push(todo);
          map.set(day.toDateString(), list);
          matched = true;
          break;
        }
      }

      if (!matched) {
        // Task has due date outside current week view
      }
    }

    return { map, unscheduled };
  }, [todos, weekDays]);

  const today = new Date();

  return (
    <div className="space-y-6">
      {/* Calendar Header Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-blue-50 dark:bg-blue-950/60 rounded-xl text-blue-600 dark:text-blue-400">
            <CalendarIcon className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Weekly Schedule
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {formattedWeekRange}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleToday}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg transition-colors"
          >
            Today
          </button>
          <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-lg p-0.5">
            <button
              type="button"
              onClick={handlePrevWeek}
              aria-label="Previous week"
              className="p-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md hover:bg-white dark:hover:bg-slate-900 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleNextWeek}
              aria-label="Next week"
              className="p-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md hover:bg-white dark:hover:bg-slate-900 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Weekly Grid */}
      <div className="grid grid-cols-1 md:grid-cols-7 gap-4">
        {weekDays.map((day) => {
          const dayKey = day.toDateString();
          const dayTasks = tasksByDay.map.get(dayKey) || [];
          const isToday = isSameDay(day, today);

          const dayName = new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(day);
          const dateNum = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(day);

          return (
            <div
              key={dayKey}
              className={`flex flex-col bg-white dark:bg-slate-900 border rounded-2xl overflow-hidden shadow-xs transition-all ${
                isToday
                  ? 'border-blue-500 dark:border-blue-500 ring-1 ring-blue-500/20'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              {/* Day Header */}
              <div
                className={`px-3.5 py-2.5 border-b flex items-center justify-between ${
                  isToday
                    ? 'bg-blue-50/80 dark:bg-blue-950/40 border-blue-200 dark:border-blue-900/60'
                    : 'bg-slate-50/80 dark:bg-slate-900/80 border-slate-100 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`text-xs font-bold uppercase tracking-wider ${
                      isToday
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {dayName}
                  </span>
                  <span
                    className={`text-xs px-1.5 py-0.5 rounded-md font-medium ${
                      isToday
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-500 dark:text-slate-400 bg-slate-200/60 dark:bg-slate-800'
                    }`}
                  >
                    {dateNum}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => onCreateTaskWithDate(day.toISOString())}
                  title="Add task on this date"
                  className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/50 dark:hover:bg-slate-800 rounded-md transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Day Tasks List */}
              <div className="p-2.5 space-y-2 flex-1 min-h-[180px] max-h-[420px] overflow-y-auto">
                {dayTasks.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center py-6 text-center text-slate-400 dark:text-slate-500 text-xs">
                    <p>No tasks scheduled</p>
                    <button
                      type="button"
                      onClick={() => onCreateTaskWithDate(day.toISOString())}
                      className="mt-1 text-blue-600 dark:text-blue-400 hover:underline font-medium"
                    >
                      + Add task
                    </button>
                  </div>
                ) : (
                  dayTasks.map((todo) => {
                    const priorityMeta = PRIORITY_META[todo.priority];
                    return (
                      <div
                        key={todo.id}
                        onClick={() => onSelectTodo(todo)}
                        className={`group p-2.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800/80 rounded-xl hover:border-blue-500 dark:hover:border-blue-500 hover:shadow-xs transition-all cursor-pointer flex flex-col gap-1.5 ${
                          todo.completed ? 'opacity-60 bg-slate-100/40 dark:bg-slate-900/30' : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void onToggleCompleted(todo);
                              }}
                              className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                todo.completed
                                  ? 'bg-emerald-600 border-emerald-600 text-white'
                                  : 'border-slate-300 dark:border-slate-600 hover:border-blue-600 bg-white dark:bg-slate-900'
                              }`}
                            >
                              {todo.completed && <Check className="w-3 h-3 stroke-[3]" />}
                            </button>
                            <span
                              className={`text-xs font-medium truncate ${
                                todo.completed
                                  ? 'line-through text-slate-400 dark:text-slate-500'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {todo.title}
                            </span>
                          </div>
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${priorityMeta.dotClass}`}
                            title={`Priority: ${priorityMeta.label}`}
                          />
                        </div>

                        {(todo.estimatedMinutes > 0 || (todo.subtasks && todo.subtasks.length > 0)) && (
                          <div className="flex items-center gap-2 pt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                            {todo.estimatedMinutes > 0 && (
                              <span className="flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                {todo.estimatedMinutes}m
                              </span>
                            )}
                            {todo.subtasks && todo.subtasks.length > 0 && (
                              <span>
                                {todo.subtasks.filter((s) => s.completed).length}/
                                {todo.subtasks.length} subtasks
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Unscheduled Tasks Section if any */}
      {tasksByDay.unscheduled.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Unscheduled Tasks ({tasksByDay.unscheduled.length})
            </h3>
            <span className="text-xs text-slate-400">Assign a due date to view them in the calendar</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {tasksByDay.unscheduled.slice(0, 6).map((todo) => {
              const priorityMeta = PRIORITY_META[todo.priority];
              return (
                <div
                  key={todo.id}
                  onClick={() => onSelectTodo(todo)}
                  className="p-2.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800/80 rounded-xl hover:border-blue-500 transition-all cursor-pointer flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${priorityMeta.dotClass}`} />
                    <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {todo.title}
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-400 shrink-0">No due date</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
