import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertCircle,
  ArrowUpDown,
  Bell,
  Calendar,
  Check,
  Clock,
  Command,
  Download,
  ExternalLink,
  GripVertical,
  Layers,
  ListChecks,
  MessageSquare,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Sparkles,
  Sun,
  Tag,
  Timer,
  Trash2,
  Users,
  X,
  Mic,
} from 'lucide-react';
import { apiFetch, auth, logOut, signInWithGoogle } from './lib/firebase.ts';
import { exportTodosAsCsv, exportTodosAsJson } from './lib/exportUtils.ts';
import { parseQuickTaskInput } from './lib/quickParse.ts';
import {
  PRIORITY_META,
  PRIORITY_ORDER,
  RECURRENCE_META,
  RECURRENCE_OPTIONS,
  getLinkPreview,
  getTagStyle,
} from './lib/taskMeta.ts';
import { ApiReference } from './components/ApiReference.tsx';
import { CalendarGrid } from './components/CalendarGrid.tsx';
import { BatchActionBar } from './components/BatchActionBar.tsx';
import { CommandPalette, type CommandItem } from './components/CommandPalette.tsx';
import { ConfettiBurst } from './components/ConfettiBurst.tsx';
import { LinkEditor, LinkKindIcon } from './components/LinkEditor.tsx';
import {
  POMODORO_PRESETS,
  formatCountdown,
  type PomodoroMode,
  type PomodoroState,
} from './components/PomodoroBar.tsx';
import { StatsDashboard } from './components/StatsDashboard.tsx';
import { SubtaskEditor } from './components/SubtaskEditor.tsx';
import { TagEditor } from './components/TagEditor.tsx';
import { TaskDetailDrawer, type DrawerTab } from './components/TaskDetailDrawer.tsx';
import type {
  ActiveTab,
  SyncEvent,
  TagColor,
  ThemeMode,
  Todo,
  TodoActivity,
  TodoComment,
  TodoFilter,
  TodoGroupBy,
  TodoLink,
  TodoPriority,
  TodoRecurrence,
  TodoSortBy,
  TodoSubtask,
  TodoTag,
} from './types/todo.ts';

interface TodoGroup {
  key: string;
  label: string;
  dotClass?: string;
  tagColor?: TagColor;
  items: Todo[];
}

const UPCOMING_WINDOW_MS = 24 * 60 * 60 * 1000;

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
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

type DeadlineStatus = 'overdue' | 'upcoming' | 'scheduled' | 'completed';

function getDeadlineInfo(
  todo: Todo,
  nowMs: number,
): { status: DeadlineStatus; label: string } | null {
  if (!todo.dueAt) return null;
  const dueMs = new Date(todo.dueAt).getTime();
  if (Number.isNaN(dueMs)) return null;
  const formatted = formatTimestamp(todo.dueAt);

  if (todo.completed) {
    return { status: 'completed', label: `Due ${formatted}` };
  }
  if (dueMs < nowMs) {
    return { status: 'overdue', label: `Overdue · ${formatted}` };
  }
  if (dueMs - nowMs <= UPCOMING_WINDOW_MS) {
    return { status: 'upcoming', label: `Upcoming · ${formatted}` };
  }
  return { status: 'scheduled', label: `Due ${formatted}` };
}

function applyOrderIds(items: Todo[], orderedIds: number[]): Todo[] {
  const indexMap = new Map<number, number>();
  orderedIds.forEach((id, idx) => indexMap.set(id, idx));

  return [...items].sort((a, b) => {
    const idxA = indexMap.get(a.id);
    const idxB = indexMap.get(b.id);
    if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
    if (idxA !== undefined) return -1;
    if (idxB !== undefined) return 1;
    return a.position - b.position;
  });
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('workspace');
  const [todos, setTodos] = useState<Todo[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [filter, setFilter] = useState<TodoFilter>('all');
  const [priorityFilter, setPriorityFilter] = useState<TodoPriority | 'all'>('all');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [groupBy, setGroupBy] = useState<TodoGroupBy>('none');
  const [sortBy, setSortBy] = useState<TodoSortBy>('manual');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Live clock for overdue / upcoming badges and reminders
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [dismissedReminders, setDismissedReminders] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('todos-dismissed-reminders');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const notifiedKeysRef = useRef<Set<string>>(new Set());
  const [notificationPermission, setNotificationPermission] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'denied',
  );

  // Theme state synced with <html class="dark">
  const [theme, setTheme] = useState<ThemeMode>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
      ? 'dark'
      : 'light',
  );

  // Live WebSocket presence & connection state
  const [activeEditors, setActiveEditors] = useState<number>(1);
  const [wsConnected, setWsConnected] = useState<boolean>(false);

  // Quick-create state
  const [newTitle, setNewTitle] = useState<string>('');
  const [newDescription, setNewDescription] = useState<string>('');
  const [newPriority, setNewPriority] = useState<TodoPriority>('medium');
  const [newRecurrence, setNewRecurrence] = useState<TodoRecurrence | null>(null);
  const [newTags, setNewTags] = useState<TodoTag[]>([]);
  const [newLinks, setNewLinks] = useState<TodoLink[]>([]);
  const [newSubtasks, setNewSubtasks] = useState<TodoSubtask[]>([]);
  const [newDueAt, setNewDueAt] = useState<string>('');
  const [newReminderAt, setNewReminderAt] = useState<string>('');
  const [showNewDetails, setShowNewDetails] = useState<boolean>(false);
  const [smartParseEnabled, setSmartParseEnabled] = useState<boolean>(true);
  const [creating, setCreating] = useState<boolean>(false);
  const [isDictatingTitle, setIsDictatingTitle] = useState<boolean>(false);
  const [isDictatingDescription, setIsDictatingDescription] = useState<boolean>(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const handleDictateTitle = () => {
    const SpeechRecognitionAPI =
      (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any }).SpeechRecognition ||
      (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any }).webkitSpeechRecognition;

    if (!SpeechRecognitionAPI) {
      alert('Speech recognition is not supported in your browser.');
      return;
    }

    try {
      const recognition = new SpeechRecognitionAPI();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = 'en-US';

      recognition.onstart = () => setIsDictatingTitle(true);
      recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        setNewTitle((prev) => (prev ? `${prev} ${transcript}` : transcript));
      };
      recognition.onerror = () => setIsDictatingTitle(false);
      recognition.onend = () => setIsDictatingTitle(false);

      recognition.start();
    } catch {
      setIsDictatingTitle(false);
    }
  };

  const handleDictateDescription = () => {
    const SpeechRecognitionAPI =
      (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any }).SpeechRecognition ||
      (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any }).webkitSpeechRecognition;

    if (!SpeechRecognitionAPI) {
      alert('Speech recognition is not supported in your browser.');
      return;
    }

    try {
      const recognition = new SpeechRecognitionAPI();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = 'en-US';

      recognition.onstart = () => setIsDictatingDescription(true);
      recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        setNewDescription((prev) => (prev ? `${prev} ${transcript}` : transcript));
      };
      recognition.onerror = () => setIsDictatingDescription(false);
      recognition.onend = () => setIsDictatingDescription(false);

      recognition.start();
    } catch {
      setIsDictatingDescription(false);
    }
  };

  // Keyboard selection, Multi-select & Command Palette
  const [focusedId, setFocusedId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const lastSelectedIdRef = useRef<number | null>(null);
  const [batchBusy, setBatchBusy] = useState<boolean>(false);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [confettiBurstKey, setConfettiBurstKey] = useState<number>(0);
  const prevViewSnapshotRef = useRef<{
    filter: TodoFilter;
    priorityFilter: TodoPriority | 'all';
    tagFilter: string | null;
    searchQuery: string;
    filteredIncompleteIds: number[];
  } | null>(null);

  // Drag-and-drop state
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);

  // Slide-over detail drawer & timeline state
  const [drawerTodoId, setDrawerTodoId] = useState<number | null>(null);
  const [drawerInitialTab, setDrawerInitialTab] = useState<DrawerTab>('details');
  const [timelinesByTodoId, setTimelinesByTodoId] = useState<
    Record<number, { comments: TodoComment[]; activities: TodoActivity[] }>
  >({});
  const [timelineLoadingId, setTimelineLoadingId] = useState<number | null>(null);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [clearingCompleted, setClearingCompleted] = useState<boolean>(false);

  // Integrated Pomodoro focus timer state
  const [pomodoro, setPomodoro] = useState<PomodoroState>({
    todoId: null,
    mode: 'focus25',
    remainingSec: POMODORO_PRESETS.focus25.seconds,
    running: false,
  });
  const [loggingPomodoro, setLoggingPomodoro] = useState<boolean>(false);
  const pomodoroAutoLoggedRef = useRef<boolean>(false);

  // Optional Firebase user attribution
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState<boolean>(false);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('todos-theme', theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
    });
    return () => unsubscribe();
  }, []);

  const loadTodos = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const res = await apiFetch('/api/todos');
      const data = (await res.json()) as { todos?: Todo[]; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to load tasks.');
      }
      setTodos(data.todos ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load tasks.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadTodos(false);
  }, [loadTodos]);

  // Real-time WebSocket synchronization with auto-reconnect
  useEffect(() => {
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let cancelled = false;
    let attempt = 0;
    let hasConnectedOnce = false;

    const connect = () => {
      if (cancelled) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(`${protocol}//${window.location.host}/ws`);

      socket.onopen = () => {
        setWsConnected(true);
        if (hasConnectedOnce) {
          void loadTodos(true);
        }
        hasConnectedOnce = true;
        attempt = 0;
      };

      socket.onmessage = (msg) => {
        try {
          const event = JSON.parse(String(msg.data)) as SyncEvent;
          if (event.type === 'presence:update') {
            setActiveEditors(event.activeCount);
          } else if (event.type === 'todo:created') {
            setTodos((prev) => {
              if (prev.some((item) => item.id === event.todo.id)) {
                return prev.map((item) =>
                  item.id === event.todo.id ? event.todo : item,
                );
              }
              return [event.todo, ...prev];
            });
          } else if (event.type === 'todo:updated') {
            setTodos((prev) =>
              prev.map((item) => (item.id === event.todo.id ? event.todo : item)),
            );
          } else if (event.type === 'todo:deleted') {
            setTodos((prev) => prev.filter((item) => item.id !== event.id));
          } else if (event.type === 'todos:reordered') {
            setTodos((prev) => applyOrderIds(prev, event.orderedIds));
          } else if (event.type === 'todos:cleared') {
            setTodos((prev) => prev.filter((item) => !item.completed));
          } else if (event.type === 'todos:batch-updated') {
            const updatedMap = new Map(event.todos.map((item) => [item.id, item]));
            setTodos((prev) => prev.map((item) => updatedMap.get(item.id) ?? item));
          } else if (event.type === 'todos:batch-deleted') {
            const deletedSet = new Set(event.deletedIds);
            setTodos((prev) => prev.filter((item) => !deletedSet.has(item.id)));
          } else if (event.type === 'todo:commented') {
            setTodos((prev) =>
              prev.map((item) =>
                item.id === event.todoId
                  ? { ...item, commentCount: event.commentCount }
                  : item,
              ),
            );
            setTimelinesByTodoId((prev) => {
              const existing = prev[event.todoId];
              if (!existing) return prev;
              const nextComments = existing.comments.some((c) => c.id === event.comment.id)
                ? existing.comments
                : [...existing.comments, event.comment];
              const nextActivities = existing.activities.some(
                (a) => a.id === event.activity.id,
              )
                ? existing.activities
                : [event.activity, ...existing.activities];
              return {
                ...prev,
                [event.todoId]: {
                  comments: nextComments,
                  activities: nextActivities,
                },
              };
            });
          } else if (event.type === 'todo:comment-deleted') {
            setTodos((prev) =>
              prev.map((item) =>
                item.id === event.todoId
                  ? { ...item, commentCount: event.commentCount }
                  : item,
              ),
            );
            setTimelinesByTodoId((prev) => {
              const existing = prev[event.todoId];
              if (!existing) return prev;
              return {
                ...prev,
                [event.todoId]: {
                  ...existing,
                  comments: existing.comments.filter((c) => c.id !== event.commentId),
                },
              };
            });
          } else if (event.type === 'todo:activity') {
            setTimelinesByTodoId((prev) => {
              const existing = prev[event.todoId];
              if (!existing) return prev;
              if (existing.activities.some((a) => a.id === event.activity.id)) {
                return prev;
              }
              return {
                ...prev,
                [event.todoId]: {
                  ...existing,
                  activities: [event.activity, ...existing.activities],
                },
              };
            });
          }
        } catch {
          // Ignore malformed event
        }
      };

      socket.onclose = () => {
        setWsConnected(false);
        if (cancelled) return;
        const delay = Math.min(1000 * Math.pow(2, attempt), 8000);
        attempt += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      };

      socket.onerror = () => {
        socket?.close();
      };
    };

    connect();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
        void loadTodos(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      socket?.close();
    };
  }, [loadTodos]);

  const counts = useMemo(() => {
    const total = todos.length;
    let completed = 0;
    let overdue = 0;
    let upcoming = 0;

    for (const t of todos) {
      if (t.completed) {
        completed += 1;
        continue;
      }
      if (t.dueAt) {
        const dueMs = new Date(t.dueAt).getTime();
        if (!Number.isNaN(dueMs)) {
          if (dueMs < nowMs) {
            overdue += 1;
          } else if (dueMs - nowMs <= UPCOMING_WINDOW_MS) {
            upcoming += 1;
          }
        }
      }
    }

    const active = total - completed;
    const rate = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { total, active, completed, overdue, upcoming, rate };
  }, [todos, nowMs]);

  const dueReminders = useMemo(() => {
    const dismissedSet = new Set(dismissedReminders);
    return todos.filter((todo) => {
      if (todo.completed || !todo.reminderAt) return false;
      const reminderMs = new Date(todo.reminderAt).getTime();
      if (Number.isNaN(reminderMs) || reminderMs > nowMs) return false;
      const key = `${todo.id}:${todo.reminderAt}`;
      return !dismissedSet.has(key);
    });
  }, [todos, nowMs, dismissedReminders]);

  // Fire optional native desktop notifications once per reminder
  useEffect(() => {
    if (notificationPermission !== 'granted' || typeof Notification === 'undefined') {
      return;
    }
    for (const todo of dueReminders) {
      const key = `${todo.id}:${todo.reminderAt}`;
      if (!notifiedKeysRef.current.has(key)) {
        notifiedKeysRef.current.add(key);
        try {
          new Notification(`Reminder: ${todo.title}`, {
            body: todo.dueAt
              ? `Due ${formatTimestamp(todo.dueAt)}`
              : todo.description || 'Scheduled task reminder',
          });
        } catch {
          // Ignore browser notification restrictions
        }
      }
    }
  }, [dueReminders, notificationPermission]);

  const dismissReminder = useCallback((todo: Todo) => {
    if (!todo.reminderAt) return;
    const key = `${todo.id}:${todo.reminderAt}`;
    setDismissedReminders((prev) => {
      if (prev.includes(key)) return prev;
      const next = [...prev, key].slice(-100);
      try {
        localStorage.setItem('todos-dismissed-reminders', JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const handleRequestNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    try {
      const result = await Notification.requestPermission();
      setNotificationPermission(result);
    } catch {
      // Ignore permission request errors
    }
  };

  const availableTags = useMemo(() => {
    const map = new Map<string, { tag: TodoTag; count: number }>();
    for (const todo of todos) {
      for (const tag of todo.tags) {
        const key = tag.name.toLowerCase();
        const existing = map.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          map.set(key, { tag, count: 1 });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.tag.name.localeCompare(b.tag.name),
    );
  }, [todos]);

  const allTagItems = useMemo(
    () => availableTags.map((entry) => entry.tag),
    [availableTags],
  );

  const parsedQuickTask = useMemo(() => {
    if (!smartParseEnabled || !newTitle.trim()) return null;
    return parseQuickTaskInput(newTitle, allTagItems);
  }, [smartParseEnabled, newTitle, allTagItems]);

  const defaultAuthorName = useMemo(() => {
    const raw = currentUser?.displayName?.trim() || currentUser?.email?.trim() || '';
    return raw || 'Workspace member';
  }, [currentUser]);

  // Fetch drawer timeline (comments + audit history) whenever drawer switches tasks
  useEffect(() => {
    if (drawerTodoId === null) return;
    let cancelled = false;
    setTimelineLoadingId(drawerTodoId);
    setTimelineError(null);

    apiFetch(`/api/todos/${drawerTodoId}/timeline`)
      .then(async (res) => {
        const data = (await res.json()) as {
          comments?: TodoComment[];
          activities?: TodoActivity[];
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Failed to load comments and history.');
        }
        if (!cancelled) {
          setTimelinesByTodoId((prev) => ({
            ...prev,
            [drawerTodoId]: {
              comments: data.comments ?? [],
              activities: data.activities ?? [],
            },
          }));
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setTimelineError(
            err instanceof Error ? err.message : 'Failed to load comments and history.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setTimelineLoadingId((curr) => (curr === drawerTodoId ? null : curr));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [drawerTodoId]);

  const recordFocusActivity = useCallback(
    async (todoId: number, summary: string) => {
      setLoggingPomodoro(true);
      try {
        const res = await apiFetch(`/api/todos/${todoId}/activity`, {
          method: 'POST',
          body: JSON.stringify({
            action: 'focus_logged',
            summary,
            actorName: defaultAuthorName,
          }),
        });
        const data = (await res.json()) as { activity?: TodoActivity; error?: string };
        if (!res.ok || !data.activity) {
          throw new Error(data.error || 'Failed to log focus session.');
        }
        setTimelinesByTodoId((prev) => {
          const existing = prev[todoId];
          if (!existing) return prev;
          if (existing.activities.some((a) => a.id === data.activity!.id)) return prev;
          return {
            ...prev,
            [todoId]: {
              ...existing,
              activities: [data.activity!, ...existing.activities],
            },
          };
        });
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to log focus session.');
      } finally {
        setLoggingPomodoro(false);
      }
    },
    [defaultAuthorName],
  );

  // Active 1-second Pomodoro countdown
  useEffect(() => {
    if (!pomodoro.running) return;
    pomodoroAutoLoggedRef.current = false;
    const timer = window.setInterval(() => {
      setPomodoro((prev) => {
        if (!prev.running) return prev;
        if (prev.remainingSec <= 1) {
          return { ...prev, remainingSec: 0, running: false };
        }
        return { ...prev, remainingSec: prev.remainingSec - 1 };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pomodoro.running]);

  // Auto-log completed Pomodoro countdown to task audit activity
  useEffect(() => {
    if (
      pomodoro.todoId !== null &&
      !pomodoro.running &&
      pomodoro.remainingSec === 0 &&
      !pomodoroAutoLoggedRef.current
    ) {
      pomodoroAutoLoggedRef.current = true;
      const targetId = pomodoro.todoId;
      const label = POMODORO_PRESETS[pomodoro.mode].label;
      void recordFocusActivity(targetId, `Completed ${label} Pomodoro session`);
      if (notificationPermission === 'granted' && typeof Notification !== 'undefined') {
        const targetTitle =
          todos.find((t) => t.id === targetId)?.title || `Task #${targetId}`;
        try {
          new Notification(`${label} complete`, {
            body: `Finished timer for ${targetTitle}`,
          });
        } catch {
          // Ignore notification restrictions
        }
      }
    }
  }, [
    pomodoro.todoId,
    pomodoro.running,
    pomodoro.remainingSec,
    pomodoro.mode,
    recordFocusActivity,
    notificationPermission,
    todos,
  ]);

  const handleStartOrTogglePomodoro = useCallback((todoId: number) => {
    pomodoroAutoLoggedRef.current = false;
    setPomodoro((prev) => {
      if (prev.todoId === todoId) {
        if (prev.remainingSec === 0) {
          return {
            ...prev,
            remainingSec: POMODORO_PRESETS[prev.mode].seconds,
            running: true,
          };
        }
        return { ...prev, running: !prev.running };
      }
      return {
        todoId,
        mode: 'focus25',
        remainingSec: POMODORO_PRESETS.focus25.seconds,
        running: true,
      };
    });
  }, []);

  const handleSwitchPomodoroMode = useCallback((todoId: number, mode: PomodoroMode) => {
    pomodoroAutoLoggedRef.current = false;
    setPomodoro({
      todoId,
      mode,
      remainingSec: POMODORO_PRESETS[mode].seconds,
      running: false,
    });
  }, []);

  const handleResetPomodoro = useCallback((todoId: number) => {
    pomodoroAutoLoggedRef.current = false;
    setPomodoro((prev) => ({
      todoId,
      mode: prev.todoId === todoId ? prev.mode : 'focus25',
      remainingSec: POMODORO_PRESETS[prev.todoId === todoId ? prev.mode : 'focus25'].seconds,
      running: false,
    }));
  }, []);

  const handleLogPomodoro = useCallback(
    async (todoId: number) => {
      if (pomodoro.todoId !== todoId) return;
      const totalSec = POMODORO_PRESETS[pomodoro.mode].seconds;
      const elapsedMin = Math.max(1, Math.round((totalSec - pomodoro.remainingSec) / 60));
      const label = POMODORO_PRESETS[pomodoro.mode].label;
      await recordFocusActivity(todoId, `Logged ${elapsedMin}m (${label}) session`);
      pomodoroAutoLoggedRef.current = false;
      setPomodoro({
        todoId,
        mode: pomodoro.mode,
        remainingSec: totalSec,
        running: false,
      });
    },
    [pomodoro, recordFocusActivity],
  );

  const handleAddComment = useCallback(
    async (todoId: number, body: string, authorName: string): Promise<boolean> => {
      setTimelineError(null);
      try {
        const res = await apiFetch(`/api/todos/${todoId}/comments`, {
          method: 'POST',
          body: JSON.stringify({ body, authorName }),
        });
        const data = (await res.json()) as {
          comment?: TodoComment;
          activity?: TodoActivity;
          commentCount?: number;
          error?: string;
        };
        if (!res.ok || !data.comment) {
          throw new Error(data.error || 'Failed to post comment.');
        }

        const nextCount = data.commentCount;
        if (typeof nextCount === 'number') {
          setTodos((prev) =>
            prev.map((item) =>
              item.id === todoId ? { ...item, commentCount: nextCount } : item,
            ),
          );
        }

        setTimelinesByTodoId((prev) => {
          const existing = prev[todoId] ?? { comments: [], activities: [] };
          const nextComments = existing.comments.some((c) => c.id === data.comment!.id)
            ? existing.comments
            : [...existing.comments, data.comment!];
          const nextActivities =
            data.activity && !existing.activities.some((a) => a.id === data.activity!.id)
              ? [data.activity, ...existing.activities]
              : existing.activities;
          return {
            ...prev,
            [todoId]: { comments: nextComments, activities: nextActivities },
          };
        });
        return true;
      } catch (err: unknown) {
        setTimelineError(err instanceof Error ? err.message : 'Failed to post comment.');
        return false;
      }
    },
    [],
  );

  const handleDeleteComment = useCallback(
    async (todoId: number, commentId: number) => {
      setTimelineError(null);
      try {
        const res = await apiFetch(`/api/todos/${todoId}/comments/${commentId}`, {
          method: 'DELETE',
        });
        const data = (await res.json()) as {
          commentCount?: number;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Failed to delete comment.');
        }
        if (typeof data.commentCount === 'number') {
          setTodos((prev) =>
            prev.map((item) =>
              item.id === todoId ? { ...item, commentCount: data.commentCount } : item,
            ),
          );
        }
        setTimelinesByTodoId((prev) => {
          const existing = prev[todoId];
          if (!existing) return prev;
          return {
            ...prev,
            [todoId]: {
              ...existing,
              comments: existing.comments.filter((c) => c.id !== commentId),
            },
          };
        });
      } catch (err: unknown) {
        setTimelineError(err instanceof Error ? err.message : 'Failed to delete comment.');
      }
    },
    [],
  );

  // Prune deleted tasks from selectedIds
  useEffect(() => {
    const existingIds = new Set(todos.map((t) => t.id));
    setSelectedIds((prev) => {
      let changed = false;
      for (const id of prev) {
        if (!existingIds.has(id)) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      const next = new Set<number>();
      for (const id of prev) {
        if (existingIds.has(id)) next.add(id);
      }
      return next;
    });
  }, [todos]);

  const filteredTodos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const activeTagKey = tagFilter ? tagFilter.toLowerCase() : null;

    const matching = todos.filter((todo) => {
      if (filter === 'active' && todo.completed) return false;
      if (filter === 'completed' && !todo.completed) return false;
      if (filter === 'overdue') {
        if (todo.completed || !todo.dueAt) return false;
        const dueMs = new Date(todo.dueAt).getTime();
        if (Number.isNaN(dueMs) || dueMs >= nowMs) return false;
      }
      if (filter === 'upcoming') {
        if (todo.completed || !todo.dueAt) return false;
        const dueMs = new Date(todo.dueAt).getTime();
        if (Number.isNaN(dueMs) || dueMs < nowMs || dueMs - nowMs > UPCOMING_WINDOW_MS) {
          return false;
        }
      }
      if (priorityFilter !== 'all' && todo.priority !== priorityFilter) {
        return false;
      }
      if (
        activeTagKey &&
        !todo.tags.some((t) => t.name.toLowerCase() === activeTagKey)
      ) {
        return false;
      }
      if (q) {
        const matchesTitle = todo.title.toLowerCase().includes(q);
        const matchesDescription = todo.description.toLowerCase().includes(q);
        const matchesTag = todo.tags.some((t) => t.name.toLowerCase().includes(q));
        const matchesLink = todo.links.some(
          (l) =>
            l.label.toLowerCase().includes(q) || l.url.toLowerCase().includes(q),
        );
        if (!matchesTitle && !matchesDescription && !matchesTag && !matchesLink) {
          return false;
        }
      }
      return true;
    });

    if (sortBy === 'manual') {
      return matching;
    }

    return [...matching].sort((a, b) => {
      if (sortBy === 'priority') {
        const diff = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
        if (diff !== 0) return diff;
        return a.position - b.position;
      }
      if (sortBy === 'dueDate') {
        const aDue = a.dueAt ? new Date(a.dueAt).getTime() : Number.POSITIVE_INFINITY;
        const bDue = b.dueAt ? new Date(b.dueAt).getTime() : Number.POSITIVE_INFINITY;
        if (aDue !== bDue) return aDue - bDue;
        return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
      }
      // newest
      return (
        new Date(b.insertedAt).getTime() - new Date(a.insertedAt).getTime() ||
        b.id - a.id
      );
    });
  }, [todos, filter, priorityFilter, tagFilter, searchQuery, sortBy, nowMs]);

  const groupedTodos = useMemo<TodoGroup[]>(() => {
    if (groupBy === 'none') {
      return [{ key: 'all', label: '', items: filteredTodos }];
    }

    if (groupBy === 'priority') {
      const order: TodoPriority[] = ['urgent', 'high', 'medium', 'low'];
      return order
        .map((p) => ({
          key: `priority-${p}`,
          label: PRIORITY_META[p].label,
          dotClass: PRIORITY_META[p].dotClass,
          items: filteredTodos.filter((t) => t.priority === p),
        }))
        .filter((g) => g.items.length > 0);
    }

    if (groupBy === 'status') {
      return [
        {
          key: 'status-active',
          label: 'Active',
          items: filteredTodos.filter((t) => !t.completed),
        },
        {
          key: 'status-completed',
          label: 'Completed',
          items: filteredTodos.filter((t) => t.completed),
        },
      ].filter((g) => g.items.length > 0);
    }

    // groupBy === 'tag'
    const tagMap = new Map<string, { label: string; colorTag: TodoTag; items: Todo[] }>();
    const untagged: Todo[] = [];

    for (const todo of filteredTodos) {
      if (todo.tags.length === 0) {
        untagged.push(todo);
        continue;
      }
      for (const tag of todo.tags) {
        const key = tag.name.toLowerCase();
        const existing = tagMap.get(key);
        if (existing) {
          existing.items.push(todo);
        } else {
          tagMap.set(key, { label: tag.name, colorTag: tag, items: [todo] });
        }
      }
    }

    const groups: TodoGroup[] = Array.from(tagMap.entries())
      .sort((a, b) => a[1].label.localeCompare(b[1].label))
      .map(([key, value]) => ({
        key: `tag-${key}`,
        label: value.label,
        tagColor: value.colorTag.color,
        items: value.items,
      }));

    if (untagged.length > 0) {
      groups.push({
        key: 'tag-untagged',
        label: 'Untagged',
        tagColor: 'slate',
        items: untagged,
      });
    }

    return groups;
  }, [filteredTodos, groupBy]);

  useEffect(() => {
    if (loading || activeTab !== 'workspace') {
      prevViewSnapshotRef.current = null;
      return;
    }

    const currentIncompleteIds = filteredTodos
      .filter((t) => !t.completed)
      .map((t) => t.id);

    const prev = prevViewSnapshotRef.current;
    if (
      prev &&
      prev.filter === filter &&
      prev.priorityFilter === priorityFilter &&
      prev.tagFilter === tagFilter &&
      prev.searchQuery === searchQuery &&
      prev.filteredIncompleteIds.length > 0 &&
      currentIncompleteIds.length === 0
    ) {
      const completedInView = prev.filteredIncompleteIds.some((id) =>
        todos.some((t) => t.id === id && t.completed),
      );
      if (completedInView) {
        setConfettiBurstKey((k) => k + 1);
      }
    }

    prevViewSnapshotRef.current = {
      filter,
      priorityFilter,
      tagFilter,
      searchQuery,
      filteredIncompleteIds: currentIncompleteIds,
    };
  }, [todos, filteredTodos, filter, priorityFilter, tagFilter, searchQuery, loading, activeTab]);

  useEffect(() => {
    if (filteredTodos.length === 0) {
      setFocusedId(null);
    } else if (focusedId === null || !filteredTodos.some((t) => t.id === focusedId)) {
      setFocusedId(filteredTodos[0].id);
    }
  }, [filteredTodos, focusedId]);

  const handleFocusComposer = useCallback(() => {
    setActiveTab('workspace');
    requestAnimationFrame(() => {
      titleInputRef.current?.focus();
    });
  }, []);

  const handleCreateTodo = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawTrimmed = newTitle.trim();
    if (!rawTrimmed || creating) return;

    const parsed = smartParseEnabled ? parseQuickTaskInput(rawTrimmed, allTagItems) : null;
    const finalTitle = parsed ? parsed.cleanTitle : rawTrimmed;
    const finalPriority = parsed?.priority ?? newPriority;
    const finalRecurrence = newRecurrence ?? parsed?.recurrence ?? null;
    const finalDueAt =
      fromLocalDatetimeInput(newDueAt) ?? (parsed?.dueAt ? parsed.dueAt.toISOString() : null);

    // Merge parsed #tags with manually added tags (deduplicated up to 8)
    const mergedTags: TodoTag[] = [...newTags];
    if (parsed?.tags.length) {
      const seen = new Set(mergedTags.map((t) => t.name.toLowerCase()));
      for (const parsedTag of parsed.tags) {
        if (!seen.has(parsedTag.name.toLowerCase()) && mergedTags.length < 8) {
          seen.add(parsedTag.name.toLowerCase());
          mergedTags.push(parsedTag);
        }
      }
    }

    setCreating(true);
    setError(null);

    try {
      const res = await apiFetch('/api/todos', {
        method: 'POST',
        body: JSON.stringify({
          title: finalTitle,
          description: newDescription.trim(),
          priority: finalPriority,
          recurrence: finalRecurrence,
          tags: mergedTags,
          links: newLinks,
          subtasks: newSubtasks,
          dueAt: finalDueAt,
          reminderAt: fromLocalDatetimeInput(newReminderAt),
        }),
      });
      const data = (await res.json()) as { todo?: Todo; error?: string };
      if (!res.ok || !data.todo) {
        throw new Error(data.error || 'Failed to create task.');
      }

      setTodos((prev) =>
        prev.some((t) => t.id === data.todo!.id) ? prev : [data.todo!, ...prev],
      );
      setFocusedId(data.todo.id);
      setNewTitle('');
      setNewDescription('');
      setNewPriority('medium');
      setNewRecurrence(null);
      setNewTags([]);
      setNewLinks([]);
      setNewSubtasks([]);
      setNewDueAt('');
      setNewReminderAt('');
      setShowNewDetails(false);
      setSmartParseEnabled(true);
      if (filter === 'completed') {
        setFilter('all');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create task.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleCompleted = useCallback(async (todo: Todo) => {
    const nextCompleted = !todo.completed;
    setTodos((prev) =>
      prev.map((item) =>
        item.id === todo.id ? { ...item, completed: nextCompleted } : item,
      ),
    );
    setError(null);

    try {
      const res = await apiFetch(`/api/todos/${todo.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ completed: nextCompleted }),
      });
      const data = (await res.json()) as {
        todo?: Todo;
        nextOccurrence?: Todo;
        error?: string;
      };
      if (!res.ok || !data.todo) {
        throw new Error(data.error || 'Failed to update task.');
      }
      setTodos((prev) => {
        const updated = prev.map((item) => (item.id === todo.id ? data.todo! : item));
        if (
          data.nextOccurrence &&
          !updated.some((item) => item.id === data.nextOccurrence!.id)
        ) {
          return [data.nextOccurrence, ...updated];
        }
        return updated;
      });
    } catch (err: unknown) {
      setTodos((prev) =>
        prev.map((item) =>
          item.id === todo.id ? { ...item, completed: todo.completed } : item,
        ),
      );
      setError(err instanceof Error ? err.message : 'Failed to update task.');
    }
  }, []);

  const handleSnoozeReminder = async (todo: Todo, minutes = 15) => {
    const snoozedIso = new Date(Date.now() + minutes * 60 * 1000).toISOString();
    setError(null);

    try {
      const res = await apiFetch(`/api/todos/${todo.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ reminderAt: snoozedIso }),
      });
      const data = (await res.json()) as { todo?: Todo; error?: string };
      if (!res.ok || !data.todo) {
        throw new Error(data.error || 'Failed to snooze reminder.');
      }
      setTodos((prev) =>
        prev.map((item) => (item.id === todo.id ? data.todo! : item)),
      );
      setNowMs(Date.now());
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to snooze reminder.');
    }
  };

  const drawerTodo = useMemo(
    () =>
      drawerTodoId !== null
        ? todos.find((t) => t.id === drawerTodoId) ?? null
        : null,
    [todos, drawerTodoId],
  );

  const openDrawer = useCallback((todo: Todo, tab: DrawerTab = 'details') => {
    setDrawerInitialTab(tab);
    setDrawerTodoId(todo.id);
    setFocusedId(todo.id);
  }, []);

  const closeDrawer = useCallback(() => {
    setDrawerTodoId(null);
  }, []);

  const handleSaveDrawer = useCallback(
    async (
      id: number,
      patch: {
        title: string;
        description: string;
        priority: TodoPriority;
        recurrence: TodoRecurrence | null;
        tags: TodoTag[];
        links: TodoLink[];
        subtasks: TodoSubtask[];
        dueAt: string | null;
        reminderAt: string | null;
      },
    ) => {
      setSavingId(id);
      setError(null);

      try {
        const res = await apiFetch(`/api/todos/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
        const data = (await res.json()) as { todo?: Todo; error?: string };
        if (!res.ok || !data.todo) {
          throw new Error(data.error || 'Failed to save changes.');
        }

        setTodos((prev) => prev.map((item) => (item.id === id ? data.todo! : item)));
        setDrawerTodoId(null);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to save changes.');
      } finally {
        setSavingId(null);
      }
    },
    [],
  );

  const handleQuickSubtasksChange = useCallback(
    async (id: number, subtasks: TodoSubtask[]) => {
      const previous = todos;
      setTodos((prev) =>
        prev.map((item) => (item.id === id ? { ...item, subtasks } : item)),
      );
      setError(null);

      try {
        const res = await apiFetch(`/api/todos/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ subtasks }),
        });
        const data = (await res.json()) as { todo?: Todo; error?: string };
        if (!res.ok || !data.todo) {
          throw new Error(data.error || 'Failed to update subtasks.');
        }
        setTodos((prev) =>
          prev.map((item) => (item.id === id ? data.todo! : item)),
        );
      } catch (err: unknown) {
        setTodos(previous);
        setError(err instanceof Error ? err.message : 'Failed to update subtasks.');
      }
    },
    [todos],
  );

  const handleDeleteTodo = useCallback(
    async (id: number) => {
      setDeletingId(id);
      setError(null);

      try {
        const res = await apiFetch(`/api/todos/${id}`, {
          method: 'DELETE',
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Failed to delete task.');
        }

        setTodos((prev) => prev.filter((item) => item.id !== id));
        if (drawerTodoId === id) {
          setDrawerTodoId(null);
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to delete task.');
      } finally {
        setDeletingId(null);
      }
    },
    [drawerTodoId],
  );

  const handleClearCompleted = useCallback(async () => {
    if (counts.completed === 0 || clearingCompleted) return;
    setClearingCompleted(true);
    setError(null);

    try {
      const res = await apiFetch('/api/todos/clear-completed', {
        method: 'POST',
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to clear completed tasks.');
      }
      setTodos((prev) => prev.filter((item) => !item.completed));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to clear completed tasks.');
    } finally {
      setClearingCompleted(false);
    }
  }, [counts.completed, clearingCompleted]);

  const handleToggleSelect = useCallback(
    (id: number, shiftKey = false) => {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (shiftKey && lastSelectedIdRef.current !== null) {
          const anchorIdx = filteredTodos.findIndex(
            (t) => t.id === lastSelectedIdRef.current,
          );
          const targetIdx = filteredTodos.findIndex((t) => t.id === id);
          if (anchorIdx !== -1 && targetIdx !== -1) {
            const start = Math.min(anchorIdx, targetIdx);
            const end = Math.max(anchorIdx, targetIdx);
            for (let i = start; i <= end; i++) {
              next.add(filteredTodos[i].id);
            }
            lastSelectedIdRef.current = id;
            return next;
          }
        }
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        lastSelectedIdRef.current = id;
        return next;
      });
    },
    [filteredTodos],
  );

  const allVisibleSelected = useMemo(
    () =>
      filteredTodos.length > 0 &&
      filteredTodos.every((todo) => selectedIds.has(todo.id)),
    [filteredTodos, selectedIds],
  );

  const handleToggleSelectAllVisible = useCallback(() => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const todo of filteredTodos) {
          next.delete(todo.id);
        }
      } else {
        for (const todo of filteredTodos) {
          next.add(todo.id);
        }
      }
      return next;
    });
  }, [allVisibleSelected, filteredTodos]);

  const handleClearSelection = useCallback(() => {
    setSelectedIds(new Set());
    lastSelectedIdRef.current = null;
  }, []);

  const runBatchAction = useCallback(
    async (
      payload:
        | { action: 'complete' | 'reopen' | 'delete' }
        | { action: 'priority'; priority: TodoPriority }
        | { action: 'add-tag'; tag: TodoTag }
        | { action: 'remove-tag'; tagName: string },
    ) => {
      const ids = Array.from(selectedIds);
      if (ids.length === 0 || batchBusy) return;

      setBatchBusy(true);
      setError(null);

      try {
        const res = await apiFetch('/api/todos/batch', {
          method: 'POST',
          body: JSON.stringify({ ids, ...payload }),
        });
        const data = (await res.json()) as {
          todos?: Todo[];
          createdTodos?: Todo[];
          deletedIds?: number[];
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Batch action failed.');
        }

        if (payload.action === 'delete') {
          const deletedSet = new Set(data.deletedIds ?? ids);
          setTodos((prev) => prev.filter((t) => !deletedSet.has(t.id)));
          setSelectedIds(new Set());
          lastSelectedIdRef.current = null;
        } else if (data.todos) {
          const updatedMap = new Map(data.todos.map((t) => [t.id, t]));
          const spawned = (data.createdTodos ?? []).filter(
            (s) => !updatedMap.has(s.id),
          );
          setTodos((prev) => {
            const next = prev.map((t) => updatedMap.get(t.id) ?? t);
            const existingIds = new Set(next.map((t) => t.id));
            const uniqueSpawned = spawned.filter((s) => !existingIds.has(s.id));
            return uniqueSpawned.length > 0 ? [...uniqueSpawned, ...next] : next;
          });
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Batch action failed.');
      } finally {
        setBatchBusy(false);
      }
    },
    [selectedIds, batchBusy],
  );

  const persistReorder = useCallback(
    async (nextList: Todo[], previousList: Todo[]) => {
      setTodos(nextList);
      setError(null);
      const orderedIds = nextList.map((item) => item.id);

      try {
        const res = await apiFetch('/api/todos/reorder', {
          method: 'POST',
          body: JSON.stringify({ orderedIds }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Failed to reorder tasks.');
        }
      } catch (err: unknown) {
        setTodos(previousList);
        setError(err instanceof Error ? err.message : 'Failed to reorder tasks.');
      }
    },
    [],
  );

  const moveItemRelative = useCallback(
    (sourceId: number, targetId: number) => {
      if (sourceId === targetId) return;
      const previous = todos;
      const fromIndex = todos.findIndex((t) => t.id === sourceId);
      const toIndex = todos.findIndex((t) => t.id === targetId);
      if (fromIndex === -1 || toIndex === -1) return;

      const updated = [...todos];
      const [moved] = updated.splice(fromIndex, 1);
      updated.splice(toIndex, 0, moved);
      void persistReorder(updated, previous);
    },
    [todos, persistReorder],
  );

  const moveFocusedByOffset = useCallback(
    (id: number, offset: -1 | 1) => {
      const visibleIdx = filteredTodos.findIndex((t) => t.id === id);
      if (visibleIdx === -1) return;
      const targetVisible = filteredTodos[visibleIdx + offset];
      if (!targetVisible) return;
      moveItemRelative(id, targetVisible.id);
    },
    [filteredTodos, moveItemRelative],
  );

  const handleAuthToggle = async () => {
    setAuthBusy(true);
    try {
      if (currentUser) {
        await logOut();
      } else {
        await signInWithGoogle();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Sign-in could not be completed.');
    } finally {
      setAuthBusy(false);
    }
  };

  // Global keyboard-first navigation & shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }

      if (paletteOpen) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isTyping =
        tag === 'input' || tag === 'textarea' || target?.isContentEditable;

      if (e.key === 'Escape') {
        if (drawerTodoId !== null) {
          e.preventDefault();
          closeDrawer();
        } else if (selectedIds.size > 0) {
          e.preventDefault();
          handleClearSelection();
        } else if (isTyping && target instanceof HTMLElement) {
          target.blur();
        }
        return;
      }

      if (drawerTodoId !== null) return;
      if (isTyping) return;
      if (activeTab !== 'workspace') return;

      const currentIdx = filteredTodos.findIndex((t) => t.id === focusedId);
      const focusedTodo = currentIdx >= 0 ? filteredTodos[currentIdx] : undefined;

      if (e.altKey && e.key === 'ArrowUp' && focusedTodo) {
        e.preventDefault();
        moveFocusedByOffset(focusedTodo.id, -1);
        return;
      }
      if (e.altKey && e.key === 'ArrowDown' && focusedTodo) {
        e.preventDefault();
        moveFocusedByOffset(focusedTodo.id, 1);
        return;
      }

      if (e.key === 'j' || e.key === 'ArrowDown') {
        if (filteredTodos.length > 0) {
          e.preventDefault();
          const nextIdx =
            currentIdx < 0 ? 0 : Math.min(currentIdx + 1, filteredTodos.length - 1);
          setFocusedId(filteredTodos[nextIdx].id);
        }
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        if (filteredTodos.length > 0) {
          e.preventDefault();
          const prevIdx = currentIdx <= 0 ? 0 : currentIdx - 1;
          setFocusedId(filteredTodos[prevIdx].id);
        }
      } else if ((e.key === 'x' || e.key === ' ') && focusedTodo) {
        e.preventDefault();
        void handleToggleCompleted(focusedTodo);
      } else if (e.key === 's' && focusedTodo) {
        e.preventDefault();
        handleToggleSelect(focusedTodo.id, e.shiftKey);
      } else if ((e.key === 'e' || e.key === 'Enter') && focusedTodo) {
        e.preventDefault();
        openDrawer(focusedTodo);
      } else if ((e.key === 'Backspace' || e.key === 'Delete') && focusedTodo) {
        e.preventDefault();
        void handleDeleteTodo(focusedTodo.id);
      } else if (e.key === 'c' || e.key === 'n') {
        e.preventDefault();
        handleFocusComposer();
      } else if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === '1') {
        setFilter('all');
      } else if (e.key === '2') {
        setFilter('active');
      } else if (e.key === '3') {
        setFilter('upcoming');
      } else if (e.key === '4') {
        setFilter('overdue');
      } else if (e.key === '5') {
        setFilter('completed');
      } else if (e.key === 'd') {
        e.preventDefault();
        toggleTheme();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTab,
    paletteOpen,
    drawerTodoId,
    selectedIds.size,
    filteredTodos,
    focusedId,
    closeDrawer,
    handleClearSelection,
    handleToggleSelect,
    moveFocusedByOffset,
    handleToggleCompleted,
    openDrawer,
    handleDeleteTodo,
    handleFocusComposer,
    toggleTheme,
  ]);

  const commands = useMemo<CommandItem[]>(() => {
    const focusedTodo = todos.find((t) => t.id === focusedId);
    const items: CommandItem[] = [
      {
        id: 'new-task',
        label: 'Add new task',
        group: 'Actions',
        shortcut: 'N',
        run: handleFocusComposer,
      },
      {
        id: 'focus-search',
        label: 'Search tasks',
        group: 'Actions',
        shortcut: '/',
        run: () => {
          setActiveTab('workspace');
          requestAnimationFrame(() => searchInputRef.current?.focus());
        },
      },
      {
        id: 'toggle-theme',
        label: theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode',
        group: 'Appearance',
        shortcut: 'D',
        run: toggleTheme,
      },
      {
        id: 'filter-all',
        label: 'Show all tasks',
        group: 'Filters',
        shortcut: '1',
        run: () => {
          setActiveTab('workspace');
          setFilter('all');
        },
      },
      {
        id: 'filter-active',
        label: 'Show active tasks',
        group: 'Filters',
        shortcut: '2',
        run: () => {
          setActiveTab('workspace');
          setFilter('active');
        },
      },
      {
        id: 'filter-upcoming',
        label: 'Show upcoming deadlines',
        group: 'Filters',
        shortcut: '3',
        run: () => {
          setActiveTab('workspace');
          setFilter('upcoming');
        },
      },
      {
        id: 'filter-overdue',
        label: 'Show overdue tasks',
        group: 'Filters',
        shortcut: '4',
        run: () => {
          setActiveTab('workspace');
          setFilter('overdue');
        },
      },
      {
        id: 'filter-completed',
        label: 'Show completed tasks',
        group: 'Filters',
        shortcut: '5',
        run: () => {
          setActiveTab('workspace');
          setFilter('completed');
        },
      },
      {
        id: 'select-all-visible',
        label: allVisibleSelected ? 'Deselect all visible tasks' : 'Select all visible tasks',
        group: 'Actions',
        run: () => {
          setActiveTab('workspace');
          handleToggleSelectAllVisible();
        },
      },
      {
        id: 'group-priority',
        label: 'Group tasks by priority',
        group: 'Organize',
        run: () => {
          setActiveTab('workspace');
          setGroupBy('priority');
        },
      },
      {
        id: 'group-tag',
        label: 'Group tasks by tag',
        group: 'Organize',
        run: () => {
          setActiveTab('workspace');
          setGroupBy('tag');
        },
      },
      {
        id: 'group-none',
        label: 'Clear task grouping',
        group: 'Organize',
        run: () => {
          setActiveTab('workspace');
          setGroupBy('none');
        },
      },
      {
        id: 'open-workspace',
        label: 'Open task workspace',
        group: 'Navigation',
        run: () => setActiveTab('workspace'),
      },
      {
        id: 'open-analytics',
        label: 'Open productivity analytics',
        group: 'Navigation',
        run: () => setActiveTab('analytics'),
      },
      {
        id: 'open-api',
        label: 'Open REST API runner',
        group: 'Navigation',
        run: () => setActiveTab('api'),
      },
      {
        id: 'export-tasks-csv',
        label: `Export visible tasks as CSV (${filteredTodos.length})`,
        group: 'Export',
        run: () => exportTodosAsCsv(filteredTodos, filter),
      },
      {
        id: 'export-tasks-json',
        label: `Export visible tasks as JSON (${filteredTodos.length})`,
        group: 'Export',
        run: () => exportTodosAsJson(filteredTodos, filter),
      },
    ];

    if (focusedTodo) {
      items.push(
        {
          id: 'select-focused',
          label: selectedIds.has(focusedTodo.id)
            ? `Deselect "${focusedTodo.title}"`
            : `Select "${focusedTodo.title}"`,
          group: 'Selected Task',
          shortcut: 'S',
          run: () => handleToggleSelect(focusedTodo.id),
        },
        {
          id: 'toggle-focused',
          label: focusedTodo.completed
            ? `Mark "${focusedTodo.title}" active`
            : `Mark "${focusedTodo.title}" complete`,
          group: 'Selected Task',
          shortcut: 'X',
          run: () => void handleToggleCompleted(focusedTodo),
        },
        {
          id: 'edit-focused',
          label: `Open details for "${focusedTodo.title}"`,
          group: 'Selected Task',
          shortcut: 'E',
          run: () => {
            setActiveTab('workspace');
            openDrawer(focusedTodo);
          },
        },
        {
          id: 'move-up',
          label: `Move "${focusedTodo.title}" up`,
          group: 'Selected Task',
          shortcut: 'Alt+Up',
          run: () => moveFocusedByOffset(focusedTodo.id, -1),
        },
        {
          id: 'move-down',
          label: `Move "${focusedTodo.title}" down`,
          group: 'Selected Task',
          shortcut: 'Alt+Down',
          run: () => moveFocusedByOffset(focusedTodo.id, 1),
        },
        {
          id: 'delete-focused',
          label: `Delete "${focusedTodo.title}"`,
          group: 'Selected Task',
          shortcut: 'Del',
          run: () => void handleDeleteTodo(focusedTodo.id),
        },
      );
    }

    if (counts.completed > 0) {
      items.push({
        id: 'clear-completed',
        label: `Clear ${counts.completed} completed tasks`,
        group: 'Actions',
        run: () => void handleClearCompleted(),
      });
    }

    for (const todo of todos) {
      items.push({
        id: `jump-${todo.id}`,
        label: todo.title,
        group: `Task #${todo.id}`,
        run: () => {
          setActiveTab('workspace');
          setFilter('all');
          setPriorityFilter('all');
          setTagFilter(null);
          setSearchQuery('');
          setFocusedId(todo.id);
          openDrawer(todo);
        },
      });
    }

    return items;
  }, [
    todos,
    filteredTodos,
    filter,
    focusedId,
    selectedIds,
    allVisibleSelected,
    theme,
    counts.completed,
    handleFocusComposer,
    toggleTheme,
    handleToggleSelectAllVisible,
    handleToggleSelect,
    handleToggleCompleted,
    openDrawer,
    moveFocusedByOffset,
    handleDeleteTodo,
    handleClearCompleted,
  ]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Three-Zone Top Bar */}
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-6 h-14 flex items-center justify-between gap-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('workspace');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            Todos
          </a>

          <nav className="flex items-center gap-6" aria-label="Primary navigation">
            <button
              type="button"
              onClick={() => setActiveTab('workspace')}
              className={`py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'workspace'
                  ? 'text-slate-900 dark:text-slate-100 border-slate-900 dark:border-slate-100'
                  : 'text-slate-600 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Workspace
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('calendar')}
              className={`py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'calendar'
                  ? 'text-slate-900 dark:text-slate-100 border-slate-900 dark:border-slate-100'
                  : 'text-slate-600 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Calendar
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('analytics')}
              className={`py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'analytics'
                  ? 'text-slate-900 dark:text-slate-100 border-slate-900 dark:border-slate-100'
                  : 'text-slate-600 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Analytics
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('api')}
              className={`py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'api'
                  ? 'text-slate-900 dark:text-slate-100 border-slate-900 dark:border-slate-100'
                  : 'text-slate-600 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              REST API
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleFocusComposer}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium text-white bg-slate-900 dark:bg-blue-600 rounded-lg hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
            >
              <Plus className="w-4 h-4" />
              New Task
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-6">
        {activeTab === 'api' ? (
          <ApiReference onDataMutated={() => void loadTodos(true)} />
        ) : activeTab === 'analytics' ? (
          <StatsDashboard
            todos={todos}
            loading={loading}
            refreshing={refreshing}
            nowMs={nowMs}
            theme={theme}
            onRefresh={() => void loadTodos(true)}
            onCreateFirstTask={handleFocusComposer}
            onNavigateWorkspace={({ filter: nextFilter, tag: nextTag }) => {
              if (nextFilter !== undefined) setFilter(nextFilter);
              if (nextTag !== undefined) setTagFilter(nextTag);
              setActiveTab('workspace');
            }}
          />
        ) : activeTab === 'calendar' ? (
          <CalendarGrid
            todos={todos}
            onSelectTodo={openDrawer}
            onToggleCompleted={handleToggleCompleted}
            onCreateTaskWithDate={(dateIso) => {
              setActiveTab('workspace');
              const date = new Date(dateIso);
              if (!Number.isNaN(date.getTime())) {
                date.setHours(17, 0, 0, 0);
                const pad = (n: number) => String(n).padStart(2, '0');
                const localStr = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
                setNewDueAt(localStr);
              }
              setShowNewDetails(true);
              setTimeout(() => {
                titleInputRef.current?.focus();
              }, 100);
            }}
            onRefresh={() => void loadTodos(true)}
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[230px_1fr] gap-7 items-start">
            {/* Left Sidebar */}
            <aside className="space-y-5">
              <div>
                <h2 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2 px-2">
                  Views
                </h2>
                <div className="space-y-1">
                  {(
                    [
                      { key: 'all', label: 'All Tasks', count: counts.total },
                      { key: 'active', label: 'Active', count: counts.active },
                      { key: 'upcoming', label: 'Upcoming (24h)', count: counts.upcoming },
                      { key: 'overdue', label: 'Overdue', count: counts.overdue },
                      { key: 'completed', label: 'Completed', count: counts.completed },
                    ] as const
                  ).map((item) => {
                    const active = filter === item.key;
                    const isOverdueWarning = item.key === 'overdue' && item.count > 0;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setFilter(item.key)}
                        className={`w-full flex items-center justify-between px-3 py-2 text-sm rounded-lg transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-medium border border-slate-200 dark:border-slate-800'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/80 dark:hover:bg-slate-900/60 border border-transparent'
                        }`}
                      >
                        <span>{item.label}</span>
                        <span
                          className={`text-xs tabular-nums ${
                            isOverdueWarning
                              ? 'text-red-600 dark:text-red-400 font-medium'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {item.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {availableTags.length > 0 && (
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between px-2">
                    <h2 className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Tags
                    </h2>
                    {tagFilter && (
                      <button
                        type="button"
                        onClick={() => setTagFilter(null)}
                        className="text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:underline"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <div className="space-y-0.5">
                    {availableTags.map(({ tag, count }) => {
                      const active =
                        tagFilter !== null &&
                        tagFilter.toLowerCase() === tag.name.toLowerCase();
                      const style = getTagStyle(tag.color);
                      return (
                        <button
                          key={tag.name}
                          type="button"
                          onClick={() =>
                            setTagFilter((prev) =>
                              prev && prev.toLowerCase() === tag.name.toLowerCase()
                                ? null
                                : tag.name,
                            )
                          }
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 text-xs rounded-lg transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-medium border border-slate-200 dark:border-slate-800'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/80 dark:hover:bg-slate-900/60 border border-transparent'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2 min-w-0 truncate">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${style.swatchClass}`} />
                            <span className="truncate">{tag.name}</span>
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 px-2 space-y-2">
                <h2 className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Summary
                </h2>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600 dark:text-slate-400">Remaining</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                    {counts.active}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600 dark:text-slate-400">Overdue</span>
                  <span
                    className={`font-medium tabular-nums ${
                      counts.overdue > 0
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {counts.overdue}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600 dark:text-slate-400">Progress</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                    {counts.rate}%
                  </span>
                </div>
              </div>

              {/* Keyboard Shortcuts Cheat Sheet */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 px-2 space-y-2 hidden lg:block">
                <h2 className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Shortcuts
                </h2>
                <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                  <div className="flex items-center justify-between">
                    <span>Commands</span>
                    <kbd className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      Ctrl+K
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Navigate</span>
                    <kbd className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      J / K
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Reorder</span>
                    <kbd className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      Alt+Up/Dn
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Toggle / Select</span>
                    <kbd className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      X / S
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Edit / New / Find</span>
                    <kbd className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      E / N / /
                    </kbd>
                  </div>
                </div>
              </div>

              {/* Collaboration, Alerts & Auth Footer */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 px-2 space-y-2.5">
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {wsConnected
                      ? `${activeEditors} ${activeEditors === 1 ? 'active session' : 'active sessions'}`
                      : 'Reconnecting live sync...'}
                  </span>
                </div>

                {notificationPermission === 'default' && (
                  <button
                    type="button"
                    onClick={() => void handleRequestNotifications()}
                    className="block text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 underline underline-offset-2"
                  >
                    Enable desktop reminder alerts
                  </button>
                )}

                {currentUser ? (
                  <div className="space-y-1">
                    <div className="text-xs text-slate-800 dark:text-slate-200 font-medium truncate">
                      {currentUser.displayName || currentUser.email}
                    </div>
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={handleAuthToggle}
                      className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 underline underline-offset-2"
                    >
                      Sign out
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={handleAuthToggle}
                    className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 underline underline-offset-2"
                  >
                    {authBusy ? 'Connecting...' : 'Sign in with Google'}
                  </button>
                )}
              </div>
            </aside>

            {/* Main Task Workspace */}
            <section className="space-y-4 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                    Shared Task List
                  </h1>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    Real-time multi-device sync, optional deadlines, and manual drag-and-drop ordering.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {pomodoro.todoId !== null &&
                    (pomodoro.running ||
                      pomodoro.remainingSec < POMODORO_PRESETS[pomodoro.mode].seconds) && (() => {
                      const activeTimerTodo = todos.find((t) => t.id === pomodoro.todoId);
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            if (activeTimerTodo) {
                              openDrawer(activeTimerTodo, 'details');
                            }
                          }}
                          title="Open active Pomodoro task"
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                            pomodoro.running
                              ? 'text-blue-800 dark:text-blue-200 bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800'
                              : 'text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <Timer className="w-3.5 h-3.5 shrink-0" />
                          <span className="font-mono">
                            {formatCountdown(pomodoro.remainingSec)}
                          </span>
                          {activeTimerTodo && (
                            <span className="max-w-[120px] truncate hidden sm:inline">
                              · {activeTimerTodo.title}
                            </span>
                          )}
                        </button>
                      );
                    })()}

                  <button
                    type="button"
                    onClick={() => setPaletteOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Command className="w-3.5 h-3.5" />
                    Commands
                  </button>

                  <button
                    type="button"
                    onClick={() => exportTodosAsCsv(filteredTodos, filter)}
                    disabled={filteredTodos.length === 0}
                    title="Export visible tasks as CSV"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    CSV
                  </button>

                  <button
                    type="button"
                    onClick={() => exportTodosAsJson(filteredTodos, filter)}
                    disabled={filteredTodos.length === 0}
                    title="Export visible tasks as JSON"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    JSON
                  </button>

                  <button
                    type="button"
                    onClick={toggleTheme}
                    aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                  >
                    {theme === 'dark' ? (
                      <>
                        <Sun className="w-3.5 h-3.5" />
                        Light
                      </>
                    ) : (
                      <>
                        <Moon className="w-3.5 h-3.5" />
                        Dark
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void loadTodos(true)}
                    disabled={refreshing}
                    aria-label="Refresh tasks"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                    Sync
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-4 px-4 py-2.5 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-xl text-sm text-red-800 dark:text-red-200"
                >
                  <span>{error}</span>
                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => void loadTodos(true)}
                      className="text-xs font-medium underline underline-offset-2 hover:text-red-950 dark:hover:text-white"
                    >
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={() => setError(null)}
                      aria-label="Dismiss error"
                      className="p-1 text-red-600 dark:text-red-300 hover:text-red-900 dark:hover:text-white rounded"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* Active Reminder Banner */}
              {dueReminders.length > 0 && (
                <div
                  role="status"
                  className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/80 rounded-xl px-4 py-3 space-y-2"
                >
                  {dueReminders.map((todo) => (
                    <div
                      key={`${todo.id}:${todo.reminderAt}`}
                      className="flex flex-wrap items-center justify-between gap-3 text-sm"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Bell className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                        <span className="font-medium text-amber-950 dark:text-amber-100 truncate">
                          {todo.title}
                        </span>
                        {todo.dueAt && (
                          <span className="text-xs text-amber-800 dark:text-amber-300 tabular-nums shrink-0">
                            · Due {formatTimestamp(todo.dueAt)}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleToggleCompleted(todo)}
                          className="px-2.5 py-1 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-md transition-colors whitespace-nowrap"
                        >
                          Mark Complete
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSnoozeReminder(todo, 15)}
                          className="px-2.5 py-1 text-xs font-medium text-amber-900 dark:text-amber-200 bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 rounded-md hover:bg-amber-100/70 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                        >
                          Snooze 15m
                        </button>
                        <button
                          type="button"
                          onClick={() => dismissReminder(todo)}
                          aria-label={`Dismiss reminder for "${todo.title}"`}
                          className="px-2 py-1 text-xs font-medium text-amber-800 dark:text-amber-300 hover:text-amber-950 dark:hover:text-white transition-colors"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Compact Quick Create Composer */}
              <form
                onSubmit={handleCreateTodo}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5">
                  <label htmlFor="new-todo-title" className="sr-only">
                    Task title
                  </label>
                  <div className="relative flex-1 min-w-[180px] flex items-center">
                    <input
                      id="new-todo-title"
                      ref={titleInputRef}
                      type="text"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder='Quick add task... try "Ship release tomorrow 5pm !high #api"'
                      maxLength={200}
                      className="w-full px-3 py-2 pr-9 text-sm font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600"
                    />
                    <button
                      type="button"
                      onClick={handleDictateTitle}
                      title="Voice dictation for task title"
                      className={`absolute right-2.5 p-1 rounded-md transition-colors ${
                        isDictatingTitle
                          ? 'text-red-600 bg-red-50 dark:bg-red-950/60 animate-pulse'
                          : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-300'
                      }`}
                    >
                      <Mic className="w-4 h-4" />
                    </button>
                  </div>

                  <label htmlFor="new-todo-priority" className="sr-only">
                    Task priority
                  </label>
                  <select
                    id="new-todo-priority"
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as TodoPriority)}
                    className="px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:border-blue-600 shrink-0"
                  >
                    {(['urgent', 'high', 'medium', 'low'] as const).map((p) => (
                      <option key={p} value={p}>
                        {PRIORITY_META[p].label} priority
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => setShowNewDetails((prev) => !prev)}
                    className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 bg-slate-100 dark:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    {showNewDetails
                      ? 'Hide details'
                      : newTags.length +
                            newLinks.length +
                            newSubtasks.length +
                            (newRecurrence ? 1 : 0) >
                          0
                        ? `Details (${
                            newTags.length +
                            newLinks.length +
                            newSubtasks.length +
                            (newRecurrence ? 1 : 0)
                          })`
                        : 'Subtasks, repeat & links'}
                  </button>
                  <button
                    type="submit"
                    disabled={!newTitle.trim() || creating}
                    className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                  >
                    {creating ? 'Adding...' : 'Add'}
                  </button>
                </div>

                {newTitle.trim().length > 0 &&
                  ((smartParseEnabled && parsedQuickTask?.tokensFound) ||
                    !smartParseEnabled) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 rounded-lg text-xs">
                      {smartParseEnabled && parsedQuickTask?.tokensFound ? (
                        <>
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 shrink-0">
                              <Sparkles className="w-3 h-3" />
                              Parsed:
                            </span>
                            {parsedQuickTask.matchedLabels.map((lbl) => (
                              <span
                                key={lbl}
                                className="px-1.5 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                              >
                                {lbl}
                              </span>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => setSmartParseEnabled(false)}
                            className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 underline underline-offset-2 shrink-0"
                          >
                            Keep raw text
                          </button>
                        </>
                      ) : (
                        <>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Smart natural-language parsing paused for this task
                          </span>
                          <button
                            type="button"
                            onClick={() => setSmartParseEnabled(true)}
                            className="text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:underline shrink-0"
                          >
                            Enable smart tokens
                          </button>
                        </>
                      )}
                    </div>
                  )}

                {showNewDetails && (
                  <div className="space-y-3 pt-1">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label
                          htmlFor="new-todo-description"
                          className="text-xs font-medium text-slate-600 dark:text-slate-400"
                        >
                          Description or notes
                        </label>
                        <button
                          type="button"
                          onClick={handleDictateDescription}
                          title="Voice dictation for description"
                          className={`flex items-center gap-1 px-2 py-0.5 text-xs rounded-md transition-colors ${
                            isDictatingDescription
                              ? 'text-red-600 bg-red-50 dark:bg-red-950/60 animate-pulse font-medium'
                              : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          <Mic className="w-3.5 h-3.5" />
                          {isDictatingDescription ? 'Listening...' : 'Voice dictation'}
                        </button>
                      </div>
                      <textarea
                        id="new-todo-description"
                        rows={2}
                        value={newDescription}
                        onChange={(e) => setNewDescription(e.target.value)}
                        placeholder="Optional description or notes..."
                        maxLength={5000}
                        className="w-full px-3 py-2 text-sm text-slate-700 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600 resize-y"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="new-todo-subtasks"
                        className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                      >
                        Subtask checklist (optional)
                      </label>
                      <SubtaskEditor
                        inputId="new-todo-subtasks"
                        subtasks={newSubtasks}
                        onChange={setNewSubtasks}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="new-todo-tags"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Tags (optional)
                        </label>
                        <TagEditor
                          inputId="new-todo-tags"
                          tags={newTags}
                          onChange={setNewTags}
                          availableTags={allTagItems}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="new-todo-recurrence"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Recurring schedule (optional)
                        </label>
                        <select
                          id="new-todo-recurrence"
                          value={newRecurrence ?? ''}
                          onChange={(e) =>
                            setNewRecurrence(
                              e.target.value ? (e.target.value as TodoRecurrence) : null,
                            )
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:border-blue-600"
                        >
                          <option value="">Does not repeat</option>
                          {RECURRENCE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="new-todo-links"
                        className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                      >
                        Reference links (optional)
                      </label>
                      <LinkEditor
                        inputId="new-todo-links"
                        links={newLinks}
                        onChange={setNewLinks}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="new-todo-due"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Due date (optional)
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            id="new-todo-due"
                            type="datetime-local"
                            value={newDueAt}
                            onChange={(e) => setNewDueAt(e.target.value)}
                            className="flex-1 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:border-blue-600 tabular-nums"
                          />
                          {newDueAt && (
                            <button
                              type="button"
                              onClick={() => setNewDueAt('')}
                              className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="new-todo-reminder"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Reminder (optional)
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            id="new-todo-reminder"
                            type="datetime-local"
                            value={newReminderAt}
                            onChange={(e) => setNewReminderAt(e.target.value)}
                            className="flex-1 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:border-blue-600 tabular-nums"
                          />
                          {newReminderAt && (
                            <button
                              type="button"
                              onClick={() => setNewReminderAt('')}
                              className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </form>

              {/* Search, Grouping, Sorting & Priority Filter Bar */}
              <div className="space-y-2.5">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      ref={searchInputRef}
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter tasks or tags... (press /)"
                      aria-label="Search tasks"
                      className="w-full pl-9 pr-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  {counts.completed > 0 && (
                    <button
                      type="button"
                      disabled={clearingCompleted}
                      onClick={handleClearCompleted}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      {clearingCompleted
                        ? 'Clearing...'
                        : `Clear Completed (${counts.completed})`}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1">
                      <Layers className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <label htmlFor="group-by-select" className="text-xs text-slate-500 dark:text-slate-400">
                        Group:
                      </label>
                      <select
                        id="group-by-select"
                        value={groupBy}
                        onChange={(e) => setGroupBy(e.target.value as TodoGroupBy)}
                        className="text-xs font-medium text-slate-800 dark:text-slate-200 bg-transparent focus:outline-none"
                      >
                        <option value="none" className="dark:bg-slate-900">None</option>
                        <option value="priority" className="dark:bg-slate-900">Priority</option>
                        <option value="tag" className="dark:bg-slate-900">Tag</option>
                        <option value="status" className="dark:bg-slate-900">Status</option>
                      </select>
                    </div>

                    <div className="inline-flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1">
                      <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <label htmlFor="sort-by-select" className="text-xs text-slate-500 dark:text-slate-400">
                        Sort:
                      </label>
                      <select
                        id="sort-by-select"
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value as TodoSortBy)}
                        className="text-xs font-medium text-slate-800 dark:text-slate-200 bg-transparent focus:outline-none"
                      >
                        <option value="manual" className="dark:bg-slate-900">Manual order</option>
                        <option value="priority" className="dark:bg-slate-900">Priority</option>
                        <option value="dueDate" className="dark:bg-slate-900">Due date</option>
                        <option value="newest" className="dark:bg-slate-900">Newest</option>
                      </select>
                    </div>

                    <div className="inline-flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1">
                      <label htmlFor="priority-filter-select" className="text-xs text-slate-500 dark:text-slate-400">
                        Priority:
                      </label>
                      <select
                        id="priority-filter-select"
                        value={priorityFilter}
                        onChange={(e) =>
                          setPriorityFilter(e.target.value as TodoPriority | 'all')
                        }
                        className="text-xs font-medium text-slate-800 dark:text-slate-200 bg-transparent focus:outline-none"
                      >
                        <option value="all" className="dark:bg-slate-900">All</option>
                        <option value="urgent" className="dark:bg-slate-900">Urgent</option>
                        <option value="high" className="dark:bg-slate-900">High</option>
                        <option value="medium" className="dark:bg-slate-900">Medium</option>
                        <option value="low" className="dark:bg-slate-900">Low</option>
                      </select>
                    </div>

                    {tagFilter && (
                      <button
                        type="button"
                        onClick={() => setTagFilter(null)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900/80 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors"
                      >
                        <Tag className="w-3 h-3" />
                        <span>Tag: {tagFilter}</span>
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  {(priorityFilter !== 'all' ||
                    tagFilter !== null ||
                    groupBy !== 'none' ||
                    sortBy !== 'manual') && (
                    <button
                      type="button"
                      onClick={() => {
                        setPriorityFilter('all');
                        setTagFilter(null);
                        setGroupBy('none');
                        setSortBy('manual');
                      }}
                      className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 underline underline-offset-2 whitespace-nowrap"
                    >
                      Reset view
                    </button>
                  )}
                </div>
              </div>

              {/* Multi-Select Batch Toolbar */}
              <BatchActionBar
                selectedCount={selectedIds.size}
                allVisibleSelected={allVisibleSelected}
                busy={batchBusy}
                availableTags={allTagItems}
                onToggleSelectAllVisible={handleToggleSelectAllVisible}
                onClearSelection={handleClearSelection}
                onBatchComplete={() => void runBatchAction({ action: 'complete' })}
                onBatchReopen={() => void runBatchAction({ action: 'reopen' })}
                onBatchPriority={(priority) =>
                  void runBatchAction({ action: 'priority', priority })
                }
                onBatchAddTag={(tag) =>
                  void runBatchAction({ action: 'add-tag', tag })
                }
                onBatchDelete={() => void runBatchAction({ action: 'delete' })}
              />

              {/* Compact Keyboard-First Task List */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
                {!loading && filteredTodos.length > 0 && (
                  <div className="px-4 py-2 bg-slate-50/70 dark:bg-slate-950/40 flex items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
                    <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={handleToggleSelectAllVisible}
                        aria-label="Select all visible tasks"
                        className="w-3.5 h-3.5 rounded border-slate-300 dark:border-slate-700 accent-blue-600 cursor-pointer"
                      />
                      <span className="tabular-nums font-medium text-slate-600 dark:text-slate-300">
                        {filteredTodos.length}{' '}
                        {filteredTodos.length === 1 ? 'task' : 'tasks'}
                      </span>
                    </label>

                    <span className="text-[11px] tabular-nums">
                      {sortBy === 'manual' && groupBy === 'none'
                        ? 'Drag or Alt+Up/Down to reorder'
                        : `Grouped by ${groupBy === 'none' ? 'list' : groupBy} · Sorted by ${sortBy}`}
                    </span>
                  </div>
                )}

                {loading ? (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800" aria-busy="true">
                    {[1, 2, 3].map((idx) => (
                      <div key={idx} className="px-4 py-3 flex items-center gap-3 animate-pulse">
                        <div className="w-4 h-4 rounded bg-slate-100 dark:bg-slate-800 shrink-0" />
                        <div className="w-4 h-4 rounded bg-slate-100 dark:bg-slate-800 shrink-0" />
                        <div className="flex-1 h-4 bg-slate-100 dark:bg-slate-800 rounded w-1/2" />
                      </div>
                    ))}
                  </div>
                ) : filteredTodos.length === 0 ? (
                  <div className="px-6 py-12 text-center space-y-2.5">
                    <h3 className="text-base font-medium text-slate-900 dark:text-slate-100">
                      {todos.length === 0
                        ? 'No tasks yet'
                        : 'No tasks match your current filter'}
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                      {todos.length === 0
                        ? 'Create your first task above to start collaborating in real time.'
                        : 'Try clearing your search, priority, or tag filters.'}
                    </p>
                    <div className="pt-1">
                      {todos.length === 0 ? (
                        <button
                          type="button"
                          onClick={handleFocusComposer}
                          className="px-4 py-2 text-sm font-medium text-white bg-slate-900 dark:bg-blue-600 rounded-lg hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors"
                        >
                          Create First Task
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setFilter('all');
                            setPriorityFilter('all');
                            setTagFilter(null);
                            setSearchQuery('');
                          }}
                          className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                        >
                          Reset Filters
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  groupedTodos.map((group) => (
                    <React.Fragment key={group.key}>
                      {groupBy !== 'none' && (
                        <div className="px-4 py-2 bg-slate-50 dark:bg-slate-950/70 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                          <span className="inline-flex items-center gap-2">
                            {group.dotClass && (
                              <span className={`w-2 h-2 rounded-full ${group.dotClass}`} />
                            )}
                            {group.tagColor && (
                              <span
                                className={`w-2 h-2 rounded-full ${getTagStyle(group.tagColor).swatchClass}`}
                              />
                            )}
                            <span>{group.label}</span>
                          </span>
                          <span className="text-slate-500 dark:text-slate-400 font-normal tabular-nums">
                            {group.items.length}
                          </span>
                        </div>
                      )}

                      {group.items.map((todo) => {
                        const isDrawerOpen = drawerTodoId === todo.id;
                        const isDeleting = deletingId === todo.id;
                        const isFocused = focusedId === todo.id;
                        const isSelected = selectedIds.has(todo.id);
                        const canDrag =
                          !isDrawerOpen && sortBy === 'manual' && groupBy === 'none';
                        const isDragTarget =
                          canDrag && dragOverId === todo.id && draggedId !== todo.id;
                        const deadline = getDeadlineInfo(todo, nowMs);
                        const priorityMeta = PRIORITY_META[todo.priority];
                        const reminderDue =
                          !todo.completed &&
                          todo.reminderAt !== null &&
                          new Date(todo.reminderAt).getTime() <= nowMs;
                        const subCompleted = todo.subtasks.filter(
                          (s) => s.completed,
                        ).length;
                        const subTotal = todo.subtasks.length;

                        return (
                          <div
                            key={`${group.key}-${todo.id}`}
                            draggable={canDrag}
                            onDragStart={(e) => {
                              if (!canDrag) return;
                              setDraggedId(todo.id);
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', String(todo.id));
                            }}
                            onDragOver={(e) => {
                              if (!canDrag) return;
                              e.preventDefault();
                              e.dataTransfer.dropEffect = 'move';
                              if (dragOverId !== todo.id) {
                                setDragOverId(todo.id);
                              }
                            }}
                            onDrop={(e) => {
                              if (!canDrag) return;
                              e.preventDefault();
                              const sourceId = draggedId;
                              setDraggedId(null);
                              setDragOverId(null);
                              if (sourceId !== null && sourceId !== todo.id) {
                                moveItemRelative(sourceId, todo.id);
                              }
                            }}
                            onDragEnd={() => {
                              setDraggedId(null);
                              setDragOverId(null);
                            }}
                            onClick={() => setFocusedId(todo.id)}
                            className={`px-4 py-2.5 transition-colors ${
                              isDragTarget
                                ? 'border-t-2 border-t-blue-600 bg-blue-50/50 dark:bg-blue-950/30'
                                : ''
                            } ${
                              isDrawerOpen
                                ? 'bg-blue-50/70 dark:bg-blue-950/35 ring-1 ring-inset ring-blue-600/40'
                                : isSelected
                                  ? 'bg-blue-50/60 dark:bg-blue-950/25'
                                  : isFocused
                                    ? 'bg-slate-50/90 dark:bg-slate-800/50 ring-1 ring-inset ring-blue-600/35 dark:ring-blue-500/40'
                                    : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/30'
                            } ${draggedId === todo.id ? 'opacity-50' : ''}`}
                          >
                            <div className="flex items-start gap-2">
                              <div className="pt-2 shrink-0 flex items-center gap-1.5">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleToggleSelect(todo.id, e.shiftKey);
                                  }}
                                  onChange={() => {}}
                                  aria-label={`Select "${todo.title}"`}
                                  className="w-3.5 h-3.5 rounded border-slate-300 dark:border-slate-700 accent-blue-600 cursor-pointer"
                                />
                                {canDrag && (
                                  <span
                                    title="Drag to reorder"
                                    aria-hidden="true"
                                    className="text-slate-400 dark:text-slate-600 hover:text-slate-600 dark:hover:text-slate-400 cursor-grab active:cursor-grabbing"
                                  >
                                    <GripVertical className="w-4 h-4" />
                                  </span>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleToggleCompleted(todo);
                                }}
                                aria-label={
                                  todo.completed
                                    ? `Mark "${todo.title}" as active`
                                    : `Mark "${todo.title}" as complete`
                                }
                                aria-pressed={todo.completed}
                                className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                              >
                                <span
                                  className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
                                    todo.completed
                                      ? 'bg-emerald-600 border-emerald-600 text-white'
                                      : 'bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-transparent hover:border-slate-400 dark:hover:border-slate-500'
                                  }`}
                                >
                                  <Check className="w-3 h-3 stroke-[2.5]" />
                                </span>
                              </button>

                              <div className="flex-1 min-w-0 pt-0.5">
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openDrawer(todo);
                                    }}
                                    className={`text-left text-sm font-medium leading-snug break-words hover:underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded ${
                                      todo.completed
                                        ? 'line-through text-slate-400 dark:text-slate-500'
                                        : 'text-slate-900 dark:text-slate-100'
                                    }`}
                                  >
                                    {todo.title}
                                  </button>

                                  <span
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium rounded border whitespace-nowrap ${priorityMeta.badgeClass}`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full ${priorityMeta.dotClass}`}
                                    />
                                    {priorityMeta.label}
                                  </span>

                                  {todo.recurrence && (
                                    <span
                                      title={RECURRENCE_META[todo.recurrence].label}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium rounded border text-violet-800 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/50 border-violet-200 dark:border-violet-900/80 whitespace-nowrap"
                                    >
                                      <Repeat className="w-3 h-3 shrink-0" />
                                      {RECURRENCE_META[todo.recurrence].shortLabel}
                                    </span>
                                  )}

                                  {subTotal > 0 && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openDrawer(todo);
                                      }}
                                      title="Inspect subtask checklist"
                                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium rounded border tabular-nums whitespace-nowrap transition-colors ${
                                        subCompleted === subTotal
                                          ? 'text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900/80'
                                          : 'text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                                      }`}
                                    >
                                      <ListChecks className="w-3 h-3 shrink-0" />
                                      {subCompleted}/{subTotal}
                                    </button>
                                  )}

                                  {deadline && deadline.status === 'overdue' && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-900/80 tabular-nums whitespace-nowrap">
                                      <AlertCircle className="w-3 h-3 shrink-0" />
                                      {deadline.label}
                                    </span>
                                  )}

                                  {deadline && deadline.status === 'upcoming' && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900/80 tabular-nums whitespace-nowrap">
                                      <Clock className="w-3 h-3 shrink-0" />
                                      {deadline.label}
                                    </span>
                                  )}

                                  {deadline && deadline.status === 'scheduled' && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 tabular-nums whitespace-nowrap">
                                      <Calendar className="w-3 h-3 shrink-0" />
                                      {deadline.label}
                                    </span>
                                  )}

                                  {!todo.completed && todo.reminderAt && (
                                    <span
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border tabular-nums whitespace-nowrap ${
                                        reminderDue
                                          ? 'text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-900/80'
                                          : 'text-slate-600 dark:text-slate-400 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                                      }`}
                                    >
                                      <Bell className="w-3 h-3 shrink-0" />
                                      {reminderDue
                                        ? `Reminder active · ${formatTimestamp(todo.reminderAt)}`
                                        : `Remind ${formatTimestamp(todo.reminderAt)}`}
                                    </span>
                                  )}

                                  {(todo.commentCount ?? 0) > 0 && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openDrawer(todo, 'timeline');
                                      }}
                                      title="Open comments and audit history"
                                      className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 tabular-nums shrink-0 transition-colors"
                                    >
                                      <MessageSquare className="w-3 h-3 shrink-0" />
                                      {todo.commentCount}
                                    </button>
                                  )}

                                  <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                                    <span className="font-mono">#{todo.id}</span>
                                    <span className="mx-1.5" aria-hidden="true">·</span>
                                    <span
                                      className={
                                        todo.completed
                                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                          : ''
                                      }
                                    >
                                      {todo.completed ? 'Completed' : 'Active'}
                                    </span>
                                    {deadline && deadline.status === 'completed' && (
                                      <>
                                        <span className="mx-1.5" aria-hidden="true">·</span>
                                        <span>{deadline.label}</span>
                                      </>
                                    )}
                                    <span className="mx-1.5" aria-hidden="true">·</span>
                                    <span>{formatTimestamp(todo.updatedAt)}</span>
                                  </span>
                                </div>

                                {todo.description && (
                                  <p
                                    className={`mt-0.5 text-xs leading-relaxed break-words line-clamp-2 ${
                                      todo.completed
                                        ? 'text-slate-400 dark:text-slate-500'
                                        : 'text-slate-600 dark:text-slate-400'
                                    }`}
                                  >
                                    {todo.description}
                                  </p>
                                )}

                                {todo.tags.length > 0 && (
                                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                    {todo.tags.map((tag) => {
                                      const style = getTagStyle(tag.color);
                                      const activeTag =
                                        tagFilter !== null &&
                                        tagFilter.toLowerCase() === tag.name.toLowerCase();
                                      return (
                                        <button
                                          key={tag.name}
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setTagFilter((prev) =>
                                              prev &&
                                              prev.toLowerCase() ===
                                                tag.name.toLowerCase()
                                                ? null
                                                : tag.name,
                                            );
                                          }}
                                          title={`Filter by tag "${tag.name}"`}
                                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${style.chipClass} ${
                                            activeTag
                                              ? 'ring-1 ring-slate-900 dark:ring-white'
                                              : ''
                                          }`}
                                        >
                                          <span
                                            className={`w-1.5 h-1.5 rounded-full ${style.swatchClass}`}
                                          />
                                          {tag.name}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}

                                {todo.links.length > 0 && (
                                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                    {todo.links.map((link) => {
                                      const preview = getLinkPreview(link);
                                      if (!preview) return null;
                                      return (
                                        <a
                                          key={preview.href}
                                          href={preview.href}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          onClick={(e) => e.stopPropagation()}
                                          title={preview.href}
                                          className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md transition-colors max-w-full"
                                        >
                                          <LinkKindIcon kind={preview.kind} />
                                          <span className="truncate max-w-[180px]">
                                            {preview.primaryText}
                                          </span>
                                          {preview.secondaryText && (
                                            <span className="text-slate-400 dark:text-slate-500 truncate max-w-[140px]">
                                              · {preview.secondaryText}
                                            </span>
                                          )}
                                          <ExternalLink className="w-3 h-3 shrink-0 text-slate-400 dark:text-slate-500" />
                                        </a>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>

                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openDrawer(todo);
                                  }}
                                  aria-label={`Open details for "${todo.title}"`}
                                  className="w-8 h-8 flex items-center justify-center text-slate-400 dark:text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleDeleteTodo(todo.id);
                                  }}
                                  aria-label={`Delete "${todo.title}"`}
                                  className="w-8 h-8 flex items-center justify-center text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md transition-colors disabled:opacity-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </React.Fragment>
                  ))
                )}
              </div>
            </section>
          </div>
        )}
      </main>

      <TaskDetailDrawer
        todo={drawerTodo}
        initialTab={drawerInitialTab}
        saving={drawerTodo !== null && savingId === drawerTodo.id}
        deleting={drawerTodo !== null && deletingId === drawerTodo.id}
        availableTags={allTagItems}
        comments={
          drawerTodo ? timelinesByTodoId[drawerTodo.id]?.comments ?? [] : []
        }
        activities={
          drawerTodo ? timelinesByTodoId[drawerTodo.id]?.activities ?? [] : []
        }
        timelineLoading={
          drawerTodo !== null && timelineLoadingId === drawerTodo.id
        }
        timelineError={timelineError}
        defaultAuthorName={defaultAuthorName}
        pomodoro={pomodoro}
        pomodoroActiveTitle={
          pomodoro.todoId !== null
            ? todos.find((t) => t.id === pomodoro.todoId)?.title ?? null
            : null
        }
        loggingPomodoro={loggingPomodoro}
        onStartOrTogglePomodoro={handleStartOrTogglePomodoro}
        onSwitchPomodoroMode={handleSwitchPomodoroMode}
        onResetPomodoro={handleResetPomodoro}
        onLogPomodoro={handleLogPomodoro}
        onAddComment={handleAddComment}
        onDeleteComment={handleDeleteComment}
        onClose={closeDrawer}
        onSave={handleSaveDrawer}
        onQuickSubtasksChange={handleQuickSubtasksChange}
        onToggleCompleted={handleToggleCompleted}
        onDelete={handleDeleteTodo}
      />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        commands={commands}
      />
      <ConfettiBurst burstKey={confettiBurstKey} />
    </div>
  );
}

export default App;
