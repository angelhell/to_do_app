import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  History,
  MessageSquare,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Send,
  Sparkles,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/firebase.ts';
import { PRIORITY_META, RECURRENCE_META, RECURRENCE_OPTIONS } from '../lib/taskMeta.ts';
import { LinkEditor } from './LinkEditor.tsx';
import { PomodoroBar, type PomodoroMode, type PomodoroState } from './PomodoroBar.tsx';
import { SubtaskEditor } from './SubtaskEditor.tsx';
import { TagEditor } from './TagEditor.tsx';
import type {
  Todo,
  TodoActivity,
  TodoComment,
  TodoLink,
  TodoPriority,
  TodoRecurrence,
  TodoSubtask,
  TodoTag,
} from '../types/todo.ts';

export type DrawerTab = 'details' | 'timeline';

interface TaskDetailDrawerProps {
  todo: Todo | null;
  allTodos: Todo[];
  initialTab?: DrawerTab;
  saving: boolean;
  deleting: boolean;
  availableTags: TodoTag[];
  comments: TodoComment[];
  activities: TodoActivity[];
  timelineLoading: boolean;
  timelineError: string | null;
  defaultAuthorName: string;
  pomodoro: PomodoroState;
  pomodoroActiveTitle: string | null;
  loggingPomodoro: boolean;
  onStartOrTogglePomodoro: (todoId: number) => void;
  onSwitchPomodoroMode: (todoId: number, mode: PomodoroMode) => void;
  onResetPomodoro: (todoId: number) => void;
  onLogPomodoro: (todoId: number) => Promise<void>;
  onAddComment: (todoId: number, body: string, authorName: string) => Promise<boolean>;
  onDeleteComment: (todoId: number, commentId: number) => Promise<void>;
  onClose: () => void;
  onSave: (
    id: number,
    patch: {
      title: string;
      description: string;
      priority: TodoPriority;
      recurrence: TodoRecurrence | null;
      tags: TodoTag[];
      links: TodoLink[];
      subtasks: TodoSubtask[];
      estimatedMinutes: number;
      actualMinutes: number;
      blockedByIds: number[];
      dueAt: string | null;
      reminderAt: string | null;
    },
  ) => Promise<void>;
  onQuickSubtasksChange: (id: number, subtasks: TodoSubtask[]) => Promise<void>;
  onToggleCompleted: (todo: Todo) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
}

function toLocalDatetimeInput(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromLocalDatetimeInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

function formatDrawerTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function ActivityIcon({ action }: { action: string }) {
  if (action === 'completed') {
    return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />;
  }
  if (action === 'reopened') {
    return <RotateCcw className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />;
  }
  if (action === 'commented') {
    return <MessageSquare className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />;
  }
  if (action === 'focus_logged') {
    return <Timer className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />;
  }
  if (action === 'created') {
    return <Plus className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400 shrink-0" />;
  }
  return <Pencil className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />;
}

export const TaskDetailDrawer: React.FC<TaskDetailDrawerProps> = ({
  todo,
  initialTab = 'details',
  saving,
  deleting,
  availableTags,
  comments,
  activities,
  timelineLoading,
  timelineError,
  defaultAuthorName,
  pomodoro,
  pomodoroActiveTitle,
  loggingPomodoro,
  onStartOrTogglePomodoro,
  onSwitchPomodoroMode,
  onResetPomodoro,
  onLogPomodoro,
  onAddComment,
  onDeleteComment,
  onClose,
  onSave,
  onQuickSubtasksChange,
  onToggleCompleted,
  onDelete,
}) => {
  const [activeTab, setActiveTab] = useState<DrawerTab>(initialTab);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TodoPriority>('medium');
  const [recurrence, setRecurrence] = useState<TodoRecurrence | null>(null);
  const [tags, setTags] = useState<TodoTag[]>([]);
  const [links, setLinks] = useState<TodoLink[]>([]);
  const [subtasks, setSubtasks] = useState<TodoSubtask[]>([]);
  const [estimatedMinutes, setEstimatedMinutes] = useState<string>('0');
  const [actualMinutes, setActualMinutes] = useState<string>('0');
  const [blockedByIds, setBlockedByIds] = useState<number[]>([]);
  const [dueAt, setDueAt] = useState('');
  const [reminderAt, setReminderAt] = useState('');

  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiScheduling, setAiScheduling] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [scheduleSuggestion, setScheduleSuggestion] = useState<{
    dueAt: string | null;
    reminderAt: string | null;
    reasoning: string;
  } | null>(null);

  const handleAiSchedule = async () => {
    if (!title.trim() || aiScheduling) return;
    setAiScheduling(true);
    setAiError(null);
    setScheduleSuggestion(null);
    try {
      const res = await apiFetch('/api/ai/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          priority,
          estimatedMinutes: parseInt(estimatedMinutes, 10) || 30,
        }),
      });
      const data = (await res.json()) as {
        dueAt?: string | null;
        reminderAt?: string | null;
        reasoning?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'AI smart scheduling failed.');
      }
      setScheduleSuggestion({
        dueAt: data.dueAt || null,
        reminderAt: data.reminderAt || null,
        reasoning: data.reasoning || 'Recommended schedule based on your workload and priority.',
      });
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : 'AI smart scheduling failed.');
    } finally {
      setAiScheduling(false);
    }
  };

  const handleApplySchedule = () => {
    if (!scheduleSuggestion) return;
    if (scheduleSuggestion.dueAt) {
      setDueAt(toLocalDatetimeInput(scheduleSuggestion.dueAt));
    }
    if (scheduleSuggestion.reminderAt) {
      setReminderAt(toLocalDatetimeInput(scheduleSuggestion.reminderAt));
    }
    setScheduleSuggestion(null);
  };

  const [commentBody, setCommentBody] = useState('');
  const [authorName, setAuthorName] = useState(defaultAuthorName);
  const [postingComment, setPostingComment] = useState(false);
  const [deletingCommentId, setDeletingCommentId] = useState<number | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, todo?.id]);

  useEffect(() => {
    setAuthorName((prev) => (prev.trim() ? prev : defaultAuthorName));
  }, [defaultAuthorName]);

  useEffect(() => {
    if (!todo) return;
    setTitle(todo.title);
    setDescription(todo.description);
    setPriority(todo.priority);
    setRecurrence(todo.recurrence);
    setTags(todo.tags);
    setLinks(todo.links);
    setSubtasks(todo.subtasks);
    setEstimatedMinutes(String(todo.estimatedMinutes ?? 0));
    setActualMinutes(String(todo.actualMinutes ?? 0));
    setBlockedByIds(todo.blockedByIds ?? []);
    setDueAt(toLocalDatetimeInput(todo.dueAt));
    setReminderAt(toLocalDatetimeInput(todo.reminderAt));
  }, [todo]);

  const hasUnsavedChanges = useMemo(() => {
    if (!todo) return false;
    return (
      title.trim() !== todo.title ||
      description.trim() !== todo.description ||
      priority !== todo.priority ||
      recurrence !== todo.recurrence ||
      Number(estimatedMinutes) !== (todo.estimatedMinutes ?? 0) ||
      Number(actualMinutes) !== (todo.actualMinutes ?? 0) ||
      JSON.stringify(blockedByIds) !== JSON.stringify(todo.blockedByIds ?? []) ||
      dueAt !== toLocalDatetimeInput(todo.dueAt) ||
      reminderAt !== toLocalDatetimeInput(todo.reminderAt) ||
      JSON.stringify(tags) !== JSON.stringify(todo.tags) ||
      JSON.stringify(links) !== JSON.stringify(todo.links) ||
      JSON.stringify(subtasks) !== JSON.stringify(todo.subtasks)
    );
  }, [
    todo,
    title,
    description,
    priority,
    recurrence,
    estimatedMinutes,
    actualMinutes,
    dueAt,
    reminderAt,
    tags,
    links,
    subtasks,
  ]);

  if (!todo) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || saving) return;

    await onSave(todo.id, {
      title: trimmed,
      description: description.trim(),
      priority,
      recurrence,
      tags,
      links,
      subtasks,
      estimatedMinutes: Math.max(0, parseInt(estimatedMinutes, 10) || 0),
      actualMinutes: Math.max(0, parseInt(actualMinutes, 10) || 0),
      blockedByIds,
      dueAt: fromLocalDatetimeInput(dueAt),
      reminderAt: fromLocalDatetimeInput(reminderAt),
    });
  };

  const handleAiBreakdown = async () => {
    if (!title.trim() || aiGenerating) return;
    setAiGenerating(true);
    setAiError(null);
    try {
      const res = await apiFetch('/api/ai/breakdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title.trim(), description: description.trim() }),
      });
      const data = (await res.json()) as {
        subtasks?: string[];
        priority?: TodoPriority;
        estimatedMinutes?: number;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'AI breakdown failed.');
      }

      if (Array.isArray(data.subtasks) && data.subtasks.length > 0) {
        const nextSubtasks: TodoSubtask[] = data.subtasks.map((stepTitle, idx) => ({
          id: `ai-${idx + 1}-${Date.now()}`,
          title: stepTitle,
          completed: false,
        }));
        setSubtasks((prev) => [...prev, ...nextSubtasks]);
      }
      if (data.priority && (['urgent', 'high', 'medium', 'low'] as const).includes(data.priority)) {
        setPriority(data.priority);
      }
      if (typeof data.estimatedMinutes === 'number' && data.estimatedMinutes > 0) {
        setEstimatedMinutes(String(data.estimatedMinutes));
      }
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : 'AI breakdown failed.');
    } finally {
      setAiGenerating(false);
    }
  };

  const handleSubtasksChange = (nextSubtasks: TodoSubtask[], toggledOnly?: boolean) => {
    const dirtyBeforeSubtask =
      title.trim() !== todo.title ||
      description.trim() !== todo.description ||
      priority !== todo.priority ||
      recurrence !== todo.recurrence ||
      Number(estimatedMinutes) !== (todo.estimatedMinutes ?? 0) ||
      Number(actualMinutes) !== (todo.actualMinutes ?? 0) ||
      dueAt !== toLocalDatetimeInput(todo.dueAt) ||
      reminderAt !== toLocalDatetimeInput(todo.reminderAt) ||
      JSON.stringify(tags) !== JSON.stringify(todo.tags) ||
      JSON.stringify(links) !== JSON.stringify(todo.links);

    setSubtasks(nextSubtasks);

    if (toggledOnly && !dirtyBeforeSubtask) {
      void onQuickSubtasksChange(todo.id, nextSubtasks);
    }
  };

  const handlePostComment = async () => {
    const trimmed = commentBody.trim();
    if (!trimmed || postingComment) return;
    setPostingComment(true);
    try {
      const ok = await onAddComment(
        todo.id,
        trimmed,
        authorName.trim() || defaultAuthorName,
      );
      if (ok) {
        setCommentBody('');
      }
    } finally {
      setPostingComment(false);
    }
  };

  const handleRemoveComment = async (commentId: number) => {
    setDeletingCommentId(commentId);
    try {
      await onDeleteComment(todo.id, commentId);
    } finally {
      setDeletingCommentId(null);
    }
  };

  const displayCommentCount = Math.max(comments.length, todo.commentCount ?? 0);

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-950/45 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Task details for ${todo.title}`}
    >
      <div
        className="w-full max-w-xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => void onToggleCompleted(todo)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                todo.completed
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <Check className="w-3.5 h-3.5" />
              {todo.completed ? 'Completed' : 'Mark complete'}
            </button>

            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
              <span className="font-mono">#{todo.id}</span>
              {todo.recurrence && (
                <>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span>{RECURRENCE_META[todo.recurrence].label}</span>
                </>
              )}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={deleting}
              onClick={() => void onDelete(todo.id)}
              aria-label={`Delete "${todo.title}"`}
              className="p-2 text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close detail drawer"
              className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Integrated Pomodoro Focus Bar */}
        <PomodoroBar
          todoId={todo.id}
          pomodoro={pomodoro}
          activeTaskTitle={pomodoroActiveTitle}
          logging={loggingPomodoro}
          onStartOrToggle={onStartOrTogglePomodoro}
          onSwitchMode={onSwitchPomodoroMode}
          onReset={onResetPomodoro}
          onLogSession={onLogPomodoro}
        />

        {/* Drawer Sub-Navigation Tabs */}
        <div
          className="px-5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-6 shrink-0"
          role="tablist"
          aria-label="Task detail sections"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'details'}
            onClick={() => setActiveTab('details')}
            className={`py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'details'
                ? 'text-slate-900 dark:text-slate-100 border-slate-900 dark:border-slate-100'
                : 'text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            Details
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'timeline'}
            onClick={() => setActiveTab('timeline')}
            className={`py-2.5 inline-flex items-center gap-1.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap tabular-nums ${
              activeTab === 'timeline'
                ? 'text-slate-900 dark:text-slate-100 border-slate-900 dark:border-slate-100'
                : 'text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Comments & Activity
            {displayCommentCount > 0 && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                ({displayCommentCount})
              </span>
            )}
          </button>
        </div>

        {/* Drawer Body */}
        {activeTab === 'details' ? (
          <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-3">
                  <label
                    htmlFor={`drawer-title-${todo.id}`}
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    Task Title
                  </label>
                  <button
                    type="button"
                    disabled={aiGenerating || !title.trim()}
                    onClick={() => void handleAiBreakdown()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900/80 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/60 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <Sparkles className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                    {aiGenerating ? 'AI analyzing...' : 'AI Smart Breakdown'}
                  </button>
                </div>
                <input
                  id={`drawer-title-${todo.id}`}
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={200}
                  className="w-full px-3 py-2 text-sm font-medium text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600"
                />
                {aiError && (
                  <p className="text-[11px] text-red-600 dark:text-red-400">{aiError}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor={`drawer-desc-${todo.id}`}
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                >
                  Notes
                </label>
                <textarea
                  id={`drawer-desc-${todo.id}`}
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Add implementation notes, context, or acceptance criteria..."
                  maxLength={5000}
                  className="w-full px-3 py-2 text-sm text-slate-800 dark:text-slate-200 placeholder:text-slate-400 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600"
                />
              </div>

              {/* Subtask Checklist */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <label
                  htmlFor={`drawer-subtask-input-${todo.id}`}
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-2"
                >
                  Subtask Checklist
                </label>
                <SubtaskEditor
                  inputId={`drawer-subtask-input-${todo.id}`}
                  subtasks={subtasks}
                  onChange={handleSubtasksChange}
                />
              </div>

              {/* Task Dependencies / Blocking Chains */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Blocked By (Task Dependencies)
                </label>
                <div className="space-y-1.5 max-h-36 overflow-y-auto bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5">
                  {allTodos.filter((t) => t.id !== todo.id).length === 0 ? (
                    <p className="text-xs text-slate-400 py-1">No other tasks available to block this task.</p>
                  ) : (
                    allTodos
                      .filter((t) => t.id !== todo.id)
                      .map((other) => {
                        const isBlocked = blockedByIds.includes(other.id);
                        return (
                          <label
                            key={other.id}
                            className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer hover:bg-slate-100/60 dark:hover:bg-slate-900 p-1.5 rounded-lg transition-colors"
                          >
                            <input
                              type="checkbox"
                              checked={isBlocked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setBlockedByIds((prev) => [...prev, other.id]);
                                } else {
                                  setBlockedByIds((prev) => prev.filter((id) => id !== other.id));
                                }
                              }}
                              className="rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500 w-3.5 h-3.5"
                            />
                            <span className="truncate flex-1">
                              #{other.id}: {other.title}
                            </span>
                            {other.completed && (
                              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 shrink-0 font-medium">
                                Done
                              </span>
                            )}
                          </label>
                        );
                      })
                  )}
                </div>
              </div>

              {/* Time Tracking (Estimate vs Actual) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <label
                    htmlFor={`drawer-est-${todo.id}`}
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                  >
                    Estimated Time (Minutes)
                  </label>
                  <input
                    id={`drawer-est-${todo.id}`}
                    type="number"
                    min="0"
                    step="5"
                    value={estimatedMinutes}
                    onChange={(e) => setEstimatedMinutes(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600 tabular-nums font-mono"
                  />
                </div>

                <div>
                  <label
                    htmlFor={`drawer-act-${todo.id}`}
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                  >
                    Actual Time Spent (Minutes)
                  </label>
                  <input
                    id={`drawer-act-${todo.id}`}
                    type="number"
                    min="0"
                    step="5"
                    value={actualMinutes}
                    onChange={(e) => setActualMinutes(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600 tabular-nums font-mono"
                  />
                </div>
              </div>

              {/* Priority & Recurrence */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <label
                    htmlFor={`drawer-priority-${todo.id}`}
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                  >
                    Priority
                  </label>
                  <select
                    id={`drawer-priority-${todo.id}`}
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as TodoPriority)}
                    className="w-full px-2.5 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                  >
                    {(['urgent', 'high', 'medium', 'low'] as const).map((p) => (
                      <option key={p} value={p}>
                        {PRIORITY_META[p].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor={`drawer-recurrence-${todo.id}`}
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                  >
                    Recurring Schedule
                  </label>
                  <div className="relative">
                    <select
                      id={`drawer-recurrence-${todo.id}`}
                      value={recurrence ?? ''}
                      onChange={(e) =>
                        setRecurrence(
                          e.target.value ? (e.target.value as TodoRecurrence) : null,
                        )
                      }
                      className="w-full px-2.5 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                    >
                      <option value="">Does not repeat</option>
                      {RECURRENCE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  {recurrence && (
                    <p className="mt-1 flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <Repeat className="w-3 h-3 shrink-0" />
                      Completing this task spawns the next{' '}
                      {RECURRENCE_META[recurrence].shortLabel.toLowerCase()} occurrence.
                    </p>
                  )}
                </div>
              </div>

              {/* Due Date & Reminder */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Due Date & Reminder
                  </span>
                  <button
                    type="button"
                    onClick={handleAiSchedule}
                    disabled={aiScheduling}
                    className="px-2.5 py-1 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 shadow-sm disabled:opacity-50 transition-all cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {aiScheduling ? 'Scheduling...' : 'AI Smart Schedule'}
                  </button>
                </div>

                {scheduleSuggestion && (
                  <div className="p-3 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 rounded-xl space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                        AI Schedule Recommendation
                      </span>
                      <button
                        type="button"
                        onClick={() => setScheduleSuggestion(null)}
                        className="text-indigo-500 hover:text-indigo-700 dark:hover:text-indigo-300 text-xs"
                      >
                        Dismiss
                      </button>
                    </div>
                    <p className="text-xs text-indigo-800 dark:text-indigo-300">
                      {scheduleSuggestion.reasoning}
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={handleApplySchedule}
                        className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium rounded-lg shadow-sm"
                      >
                        Apply Schedule
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
                <div>
                  <label
                    htmlFor={`drawer-due-${todo.id}`}
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                  >
                    Due Date
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id={`drawer-due-${todo.id}`}
                      type="datetime-local"
                      value={dueAt}
                      onChange={(e) => setDueAt(e.target.value)}
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600 tabular-nums"
                    />
                    {dueAt && (
                      <button
                        type="button"
                        onClick={() => setDueAt('')}
                        className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor={`drawer-reminder-${todo.id}`}
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                  >
                    Reminder
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id={`drawer-reminder-${todo.id}`}
                      type="datetime-local"
                      value={reminderAt}
                      onChange={(e) => setReminderAt(e.target.value)}
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600 tabular-nums"
                    />
                    {reminderAt && (
                      <button
                        type="button"
                        onClick={() => setReminderAt('')}
                        className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Tags */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <label
                  htmlFor={`drawer-tags-${todo.id}`}
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                >
                  Tags
                </label>
                <TagEditor
                  inputId={`drawer-tags-${todo.id}`}
                  tags={tags}
                  onChange={setTags}
                  availableTags={availableTags}
                />
              </div>

              {/* Reference Links */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <label
                  htmlFor={`drawer-links-${todo.id}`}
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                >
                  Reference Links
                </label>
                <LinkEditor
                  inputId={`drawer-links-${todo.id}`}
                  links={links}
                  onChange={setLinks}
                />
              </div>

              {/* Audit Timestamps */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                <span>Created {formatDrawerTimestamp(todo.insertedAt)}</span>
                <span aria-hidden="true">·</span>
                <span>Updated {formatDrawerTimestamp(todo.updatedAt)}</span>
              </div>
            </div>

            {/* Drawer Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-3 shrink-0">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {hasUnsavedChanges ? 'Unsaved edits' : 'All changes saved'}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={saving || !title.trim() || !hasUnsavedChanges}
                  className="px-4 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-blue-600 rounded-lg hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-50 transition-colors"
                >
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
              {timelineError && (
                <div
                  role="alert"
                  className="px-3 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg"
                >
                  {timelineError}
                </div>
              )}

              {/* Comment Composer */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <label
                    htmlFor={`drawer-comment-body-${todo.id}`}
                    className="text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Discussion
                  </label>
                  <div className="flex items-center gap-1.5">
                    <label
                      htmlFor={`drawer-comment-author-${todo.id}`}
                      className="text-[11px] text-slate-500 dark:text-slate-400"
                    >
                      As:
                    </label>
                    <input
                      id={`drawer-comment-author-${todo.id}`}
                      type="text"
                      value={authorName}
                      onChange={(e) => setAuthorName(e.target.value)}
                      maxLength={60}
                      placeholder="Workspace member"
                      className="w-36 px-2 py-1 text-xs text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                <textarea
                  id={`drawer-comment-body-${todo.id}`}
                  rows={3}
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handlePostComment();
                    }
                  }}
                  placeholder="Leave a status note, review comment, or handoff context... (Ctrl+Enter)"
                  maxLength={2000}
                  className="w-full px-3 py-2 text-sm text-slate-800 dark:text-slate-200 placeholder:text-slate-400 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600"
                />

                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {commentBody.length}/2000
                  </span>
                  <button
                    type="button"
                    disabled={!commentBody.trim() || postingComment}
                    onClick={() => void handlePostComment()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-blue-600 rounded-lg hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-50 transition-colors"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {postingComment ? 'Posting...' : 'Post Comment'}
                  </button>
                </div>
              </div>

              {/* Comments List */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <h3 className="text-xs font-medium text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5" />
                  Comments ({comments.length})
                </h3>

                {timelineLoading && comments.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    Loading discussion...
                  </p>
                ) : comments.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    No comments yet. Add a note above to coordinate with collaborators.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {comments.map((comment) => (
                      <div key={comment.id} className="py-3 first:pt-1 last:pb-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs flex items-center gap-2 min-w-0">
                            <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {comment.authorName}
                            </span>
                            <span className="text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                              {formatDrawerTimestamp(comment.createdAt)}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={deletingCommentId === comment.id}
                            onClick={() => void handleRemoveComment(comment.id)}
                            aria-label="Delete comment"
                            className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
                          {comment.body}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Automatic Audit History Log */}
              <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                <h3 className="text-xs font-medium text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5" />
                  Audit Activity Log ({activities.length})
                </h3>

                {timelineLoading && activities.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    Loading audit log...
                  </p>
                ) : activities.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    No activity recorded yet.
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {activities.map((entry) => (
                      <li key={entry.id} className="flex items-start gap-2.5 text-xs">
                        <span className="mt-0.5">
                          <ActivityIcon action={entry.action} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-slate-700 dark:text-slate-200 break-words">
                            <span className="font-medium text-slate-900 dark:text-slate-100">
                              {entry.actorName}
                            </span>{' '}
                            <span className="text-slate-600 dark:text-slate-300">
                              {entry.summary}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums mt-0.5">
                            {formatDrawerTimestamp(entry.createdAt)}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
