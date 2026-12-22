import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Check,
  Command,
  GripVertical,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, auth, logOut, signInWithGoogle } from './lib/firebase.ts';
import { ApiReference } from './components/ApiReference.tsx';
import { CommandPalette, type CommandItem } from './components/CommandPalette.tsx';
import type { ActiveTab, SyncEvent, ThemeMode, Todo, TodoFilter } from './types/todo.ts';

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
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Theme state synced with <html class="dark">
  const [theme, setTheme] = useState<ThemeMode>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
      ? 'dark'
      : 'light',
  );

  // Live WebSocket presence & connection state
  const [activeEditors, setActiveEditors] = useState<number>(1);
  const [wsConnected, setWsConnected] = useState<boolean>(false);

  // Quick-create state (compact single-line by default, expandable notes)
  const [newTitle, setNewTitle] = useState<string>('');
  const [newDescription, setNewDescription] = useState<string>('');
  const [showNewNotes, setShowNewNotes] = useState<boolean>(false);
  const [creating, setCreating] = useState<boolean>(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Keyboard selection & Command Palette
  const [focusedId, setFocusedId] = useState<number | null>(null);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);

  // Drag-and-drop state
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);

  // Inline editing state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState<string>('');
  const [editDescription, setEditDescription] = useState<string>('');
  const [savingId, setSavingId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [clearingCompleted, setClearingCompleted] = useState<boolean>(false);

  // Optional Firebase user attribution
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState<boolean>(false);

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
    const completed = todos.filter((t) => t.completed).length;
    const active = total - completed;
    const rate = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { total, active, completed, rate };
  }, [todos]);

  const filteredTodos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return todos.filter((todo) => {
      if (filter === 'active' && todo.completed) return false;
      if (filter === 'completed' && !todo.completed) return false;
      if (q) {
        const matchesTitle = todo.title.toLowerCase().includes(q);
        const matchesDescription = todo.description.toLowerCase().includes(q);
        if (!matchesTitle && !matchesDescription) return false;
      }
      return true;
    });
  }, [todos, filter, searchQuery]);

  // Keep focusedId valid across filters/deletes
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
    const trimmedTitle = newTitle.trim();
    if (!trimmedTitle || creating) return;

    setCreating(true);
    setError(null);

    try {
      const res = await apiFetch('/api/todos', {
        method: 'POST',
        body: JSON.stringify({
          title: trimmedTitle,
          description: newDescription.trim(),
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
      setShowNewNotes(false);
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
      const data = (await res.json()) as { todo?: Todo; error?: string };
      if (!res.ok || !data.todo) {
        throw new Error(data.error || 'Failed to update task.');
      }
      setTodos((prev) =>
        prev.map((item) => (item.id === todo.id ? data.todo! : item)),
      );
    } catch (err: unknown) {
      setTodos((prev) =>
        prev.map((item) =>
          item.id === todo.id ? { ...item, completed: todo.completed } : item,
        ),
      );
      setError(err instanceof Error ? err.message : 'Failed to update task.');
    }
  }, []);

  const startEditing = useCallback((todo: Todo) => {
    setEditingId(todo.id);
    setEditTitle(todo.title);
    setEditDescription(todo.description);
    setFocusedId(todo.id);
  }, []);

  const cancelEditing = useCallback(() => {
    setEditingId(null);
    setEditTitle('');
    setEditDescription('');
  }, []);

  const handleSaveEdit = async (id: number) => {
    const trimmedTitle = editTitle.trim();
    if (!trimmedTitle) {
      setError('Task title cannot be empty.');
      return;
    }

    setSavingId(id);
    setError(null);

    try {
      const res = await apiFetch(`/api/todos/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: trimmedTitle,
          description: editDescription.trim(),
        }),
      });
      const data = (await res.json()) as { todo?: Todo; error?: string };
      if (!res.ok || !data.todo) {
        throw new Error(data.error || 'Failed to save changes.');
      }

      setTodos((prev) => prev.map((item) => (item.id === id ? data.todo! : item)));
      cancelEditing();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally {
      setSavingId(null);
    }
  };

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
        if (editingId === id) {
          cancelEditing();
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to delete task.');
      } finally {
        setDeletingId(null);
      }
    },
    [editingId, cancelEditing],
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
        if (editingId !== null) {
          e.preventDefault();
          cancelEditing();
        } else if (isTyping && target instanceof HTMLElement) {
          target.blur();
        }
        return;
      }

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
      } else if ((e.key === 'e' || e.key === 'Enter') && focusedTodo) {
        e.preventDefault();
        startEditing(focusedTodo);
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
    editingId,
    filteredTodos,
    focusedId,
    cancelEditing,
    moveFocusedByOffset,
    handleToggleCompleted,
    startEditing,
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
        id: 'filter-completed',
        label: 'Show completed tasks',
        group: 'Filters',
        shortcut: '3',
        run: () => {
          setActiveTab('workspace');
          setFilter('completed');
        },
      },
      {
        id: 'switch-tab',
        label: activeTab === 'workspace' ? 'Open REST API runner' : 'Open task workspace',
        group: 'Navigation',
        run: () => setActiveTab(activeTab === 'workspace' ? 'api' : 'workspace'),
      },
    ];

    if (focusedTodo) {
      items.push(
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
          label: `Edit "${focusedTodo.title}"`,
          group: 'Selected Task',
          shortcut: 'E',
          run: () => {
            setActiveTab('workspace');
            startEditing(focusedTodo);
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
          setSearchQuery('');
          setFocusedId(todo.id);
        },
      });
    }

    return items;
  }, [
    todos,
    focusedId,
    theme,
    activeTab,
    counts.completed,
    handleFocusComposer,
    toggleTheme,
    handleToggleCompleted,
    startEditing,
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
                      { key: 'all', label: 'All Tasks', count: counts.total, shortcut: '1' },
                      { key: 'active', label: 'Active', count: counts.active, shortcut: '2' },
                      { key: 'completed', label: 'Completed', count: counts.completed, shortcut: '3' },
                    ] as const
                  ).map((item) => {
                    const active = filter === item.key;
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
                        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {item.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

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
                  <span className="text-slate-600 dark:text-slate-400">Completed</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                    {counts.completed}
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
                    <span>Toggle / Edit</span>
                    <kbd className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      X / E
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>New / Search</span>
                    <kbd className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      N / /
                    </kbd>
                  </div>
                </div>
              </div>

              {/* Collaboration & Theme Footer */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 px-2 space-y-2.5">
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {wsConnected
                      ? `${activeEditors} ${activeEditors === 1 ? 'active session' : 'active sessions'}`
                      : 'Reconnecting live sync...'}
                  </span>
                </div>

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
                    Real-time multi-device sync with manual drag-and-drop ordering.
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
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

              {/* Compact Quick Create Composer */}
              <form
                onSubmit={handleCreateTodo}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2.5"
              >
                <div className="flex items-center gap-2.5">
                  <label htmlFor="new-todo-title" className="sr-only">
                    Task title
                  </label>
                  <input
                    id="new-todo-title"
                    ref={titleInputRef}
                    type="text"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="Quick add task... (press N)"
                    maxLength={200}
                    className="flex-1 px-3 py-2 text-sm font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewNotes((prev) => !prev)}
                    className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 bg-slate-100 dark:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    {showNewNotes ? 'Hide notes' : 'Add notes'}
                  </button>
                  <button
                    type="submit"
                    disabled={!newTitle.trim() || creating}
                    className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                  >
                    {creating ? 'Adding...' : 'Add'}
                  </button>
                </div>

                {showNewNotes && (
                  <div>
                    <label htmlFor="new-todo-description" className="sr-only">
                      Task description
                    </label>
                    <textarea
                      id="new-todo-description"
                      rows={2}
                      value={newDescription}
                      onChange={(e) => setNewDescription(e.target.value)}
                      placeholder="Optional description or steps..."
                      maxLength={5000}
                      className="w-full px-3 py-2 text-sm text-slate-700 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600 resize-y"
                    />
                  </div>
                )}
              </form>

              {/* Search & Bulk Actions Toolbar */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter tasks... (press /)"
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

              {/* Compact Keyboard-First Task List */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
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
                        : 'Try clearing your search query or switching back to All Tasks.'}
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
                  filteredTodos.map((todo) => {
                    const isEditing = editingId === todo.id;
                    const isSaving = savingId === todo.id;
                    const isDeleting = deletingId === todo.id;
                    const isFocused = focusedId === todo.id;
                    const isDragTarget = dragOverId === todo.id && draggedId !== todo.id;

                    return (
                      <div
                        key={todo.id}
                        draggable={!isEditing}
                        onDragStart={(e) => {
                          setDraggedId(todo.id);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', String(todo.id));
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverId !== todo.id) {
                            setDragOverId(todo.id);
                          }
                        }}
                        onDrop={(e) => {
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
                          isFocused
                            ? 'bg-slate-50/90 dark:bg-slate-800/50 ring-1 ring-inset ring-blue-600/35 dark:ring-blue-500/40'
                            : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/30'
                        } ${draggedId === todo.id ? 'opacity-50' : ''}`}
                      >
                        {isEditing ? (
                          <div className="space-y-2.5 py-1">
                            <div>
                              <label
                                htmlFor={`edit-title-${todo.id}`}
                                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                              >
                                Title
                              </label>
                              <input
                                id={`edit-title-${todo.id}`}
                                type="text"
                                autoFocus
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    void handleSaveEdit(todo.id);
                                  }
                                }}
                                maxLength={200}
                                className="w-full px-3 py-1.5 text-sm font-medium text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600"
                              />
                            </div>
                            <div>
                              <label
                                htmlFor={`edit-desc-${todo.id}`}
                                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                              >
                                Description
                              </label>
                              <textarea
                                id={`edit-desc-${todo.id}`}
                                rows={2}
                                value={editDescription}
                                onChange={(e) => setEditDescription(e.target.value)}
                                maxLength={5000}
                                className="w-full px-3 py-1.5 text-sm text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600"
                              />
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={isSaving || !editTitle.trim()}
                                onClick={() => void handleSaveEdit(todo.id)}
                                className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-blue-600 rounded-lg hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-50 transition-colors"
                              >
                                {isSaving ? 'Saving...' : 'Save'}
                              </button>
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={cancelEditing}
                                className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start gap-2">
                            <span
                              title="Drag to reorder"
                              aria-hidden="true"
                              className="mt-1.5 text-slate-400 dark:text-slate-600 hover:text-slate-600 dark:hover:text-slate-400 cursor-grab active:cursor-grabbing shrink-0"
                            >
                              <GripVertical className="w-4 h-4" />
                            </span>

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
                              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                                <span
                                  className={`text-sm font-medium leading-snug break-words ${
                                    todo.completed
                                      ? 'line-through text-slate-400 dark:text-slate-500'
                                      : 'text-slate-900 dark:text-slate-100'
                                  }`}
                                >
                                  {todo.title}
                                </span>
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
                                  <span className="mx-1.5" aria-hidden="true">·</span>
                                  <span>{formatTimestamp(todo.updatedAt)}</span>
                                </span>
                              </div>

                              {todo.description && (
                                <p
                                  className={`mt-0.5 text-xs leading-relaxed break-words ${
                                    todo.completed
                                      ? 'text-slate-400 dark:text-slate-500'
                                      : 'text-slate-600 dark:text-slate-400'
                                  }`}
                                >
                                  {todo.description}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  startEditing(todo);
                                }}
                                aria-label={`Edit "${todo.title}"`}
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
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>
        )}
      </main>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        commands={commands}
      />
    </div>
  );
}

export default App;
