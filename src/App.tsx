import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Check,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, auth, logOut, signInWithGoogle } from './lib/firebase.ts';
import { ApiReference } from './components/ApiReference.tsx';
import type { ActiveTab, Todo, TodoFilter } from './types/todo.ts';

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

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('workspace');
  const [todos, setTodos] = useState<Todo[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [filter, setFilter] = useState<TodoFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Quick-create state
  const [newTitle, setNewTitle] = useState<string>('');
  const [newDescription, setNewDescription] = useState<string>('');
  const [creating, setCreating] = useState<boolean>(false);
  const titleInputRef = useRef<HTMLInputElement>(null);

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

  const handleFocusComposer = () => {
    setActiveTab('workspace');
    requestAnimationFrame(() => {
      titleInputRef.current?.focus();
    });
  };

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

      setTodos((prev) => [data.todo!, ...prev]);
      setNewTitle('');
      setNewDescription('');
      if (filter === 'completed') {
        setFilter('all');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create task.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleCompleted = async (todo: Todo) => {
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
      // Rollback optimistic update
      setTodos((prev) =>
        prev.map((item) =>
          item.id === todo.id ? { ...item, completed: todo.completed } : item,
        ),
      );
      setError(err instanceof Error ? err.message : 'Failed to update task.');
    }
  };

  const startEditing = (todo: Todo) => {
    setEditingId(todo.id);
    setEditTitle(todo.title);
    setEditDescription(todo.description);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditTitle('');
    setEditDescription('');
  };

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

  const handleDeleteTodo = async (id: number) => {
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
  };

  const handleClearCompleted = async () => {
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
  };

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

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Three-Zone Top Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('workspace');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Todos
          </a>

          <nav className="flex items-center gap-6" aria-label="Primary navigation">
            <button
              type="button"
              onClick={() => setActiveTab('workspace')}
              className={`py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'workspace'
                  ? 'text-slate-900 border-slate-900'
                  : 'text-slate-600 border-transparent hover:text-slate-900'
              }`}
            >
              Workspace
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('api')}
              className={`py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'api'
                  ? 'text-slate-900 border-slate-900'
                  : 'text-slate-600 border-transparent hover:text-slate-900'
              }`}
            >
              REST API
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleFocusComposer}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
            >
              <Plus className="w-4 h-4" />
              New Task
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-8">
        {activeTab === 'api' ? (
          <ApiReference onDataMutated={() => void loadTodos(true)} />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-8 items-start">
            {/* Left Sidebar */}
            <aside className="space-y-6">
              <div>
                <h2 className="text-xs font-medium text-slate-500 mb-2.5 px-2">
                  Views
                </h2>
                <div className="space-y-1">
                  {(
                    [
                      { key: 'all', label: 'All Tasks', count: counts.total },
                      { key: 'active', label: 'Active', count: counts.active },
                      { key: 'completed', label: 'Completed', count: counts.completed },
                    ] as const
                  ).map((item) => {
                    const active = filter === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setFilter(item.key)}
                        className={`w-full flex items-center justify-between px-3 py-2.5 text-sm rounded-lg transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white text-slate-900 font-medium border border-slate-200'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80 border border-transparent'
                        }`}
                      >
                        <span>{item.label}</span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {item.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-5 border-t border-slate-200 px-2 space-y-2.5">
                <h2 className="text-xs font-medium text-slate-500">Summary</h2>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600">Remaining</span>
                  <span className="font-medium text-slate-900 tabular-nums">
                    {counts.active}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600">Completed</span>
                  <span className="font-medium text-slate-900 tabular-nums">
                    {counts.completed}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600">Progress</span>
                  <span className="font-medium text-slate-900 tabular-nums">
                    {counts.rate}%
                  </span>
                </div>
              </div>

              <div className="pt-5 border-t border-slate-200 px-2 space-y-2">
                <div className="text-xs font-medium text-slate-500">
                  Shared Workspace
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Open to all visitors without sign-in. Optionally sign in to tag tasks with your account.
                </p>
                {currentUser ? (
                  <div className="pt-1 space-y-2">
                    <div className="text-xs text-slate-800 font-medium truncate">
                      {currentUser.displayName || currentUser.email}
                    </div>
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={handleAuthToggle}
                      className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2"
                    >
                      Sign out
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={handleAuthToggle}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800 underline underline-offset-2"
                  >
                    {authBusy ? 'Connecting...' : 'Sign in with Google'}
                  </button>
                )}
              </div>
            </aside>

            {/* Main Task Workspace */}
            <section className="space-y-5 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
                    Shared Task List
                  </h1>
                  <p className="text-sm text-slate-600 mt-0.5">
                    Synced across devices in Cloud SQL PostgreSQL.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void loadTodos(true)}
                  disabled={refreshing}
                  className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-4 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800"
                >
                  <span>{error}</span>
                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => void loadTodos(true)}
                      className="text-xs font-medium underline underline-offset-2 hover:text-red-950"
                    >
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={() => setError(null)}
                      aria-label="Dismiss error"
                      className="p-1 text-red-600 hover:text-red-900 rounded"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* Quick Create Composer */}
              <form
                onSubmit={handleCreateTodo}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <div>
                  <label htmlFor="new-todo-title" className="sr-only">
                    Task title
                  </label>
                  <input
                    id="new-todo-title"
                    ref={titleInputRef}
                    type="text"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="Add a task title..."
                    maxLength={200}
                    className="w-full px-3.5 py-2.5 text-sm font-medium text-slate-900 placeholder:text-slate-400 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
                  />
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
                  <div className="flex-1">
                    <label htmlFor="new-todo-description" className="sr-only">
                      Task description
                    </label>
                    <textarea
                      id="new-todo-description"
                      rows={2}
                      value={newDescription}
                      onChange={(e) => setNewDescription(e.target.value)}
                      placeholder="Description or notes (optional)"
                      maxLength={5000}
                      className="w-full px-3.5 py-2 text-sm text-slate-700 placeholder:text-slate-400 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600 resize-y"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!newTitle.trim() || creating}
                    className="px-4 py-2.5 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                  >
                    {creating ? 'Adding...' : 'Add Task'}
                  </button>
                </div>
              </form>

              {/* Search & Bulk Actions Toolbar */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search tasks by title or description..."
                    aria-label="Search tasks"
                    className="w-full pl-10 pr-4 py-2 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>

                {counts.completed > 0 && (
                  <button
                    type="button"
                    disabled={clearingCompleted}
                    onClick={handleClearCompleted}
                    className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    {clearingCompleted
                      ? 'Clearing...'
                      : `Clear Completed (${counts.completed})`}
                  </button>
                )}
              </div>

              {/* Task List */}
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                {loading ? (
                  <div className="divide-y divide-slate-200" aria-busy="true">
                    {[1, 2, 3].map((idx) => (
                      <div key={idx} className="px-5 py-4 flex items-start gap-4 animate-pulse">
                        <div className="w-5 h-5 rounded border border-slate-200 bg-slate-100 mt-1 shrink-0" />
                        <div className="flex-1 space-y-2">
                          <div className="h-4 bg-slate-100 rounded w-1/3" />
                          <div className="h-3.5 bg-slate-100 rounded w-2/3" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : filteredTodos.length === 0 ? (
                  <div className="px-6 py-14 text-center space-y-3">
                    <h3 className="text-base font-medium text-slate-900">
                      {todos.length === 0
                        ? 'No tasks yet'
                        : 'No tasks match your current filter'}
                    </h3>
                    <p className="text-sm text-slate-600 max-w-md mx-auto">
                      {todos.length === 0
                        ? 'Create your first task above to start tracking work in your shared workspace.'
                        : 'Try clearing your search query or switching back to All Tasks.'}
                    </p>
                    <div className="pt-1">
                      {todos.length === 0 ? (
                        <button
                          type="button"
                          onClick={handleFocusComposer}
                          className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors"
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
                          className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors"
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

                    return (
                      <div key={todo.id} className="px-5 py-4 hover:bg-slate-50/60 transition-colors">
                        {isEditing ? (
                          <div className="space-y-3">
                            <div>
                              <label
                                htmlFor={`edit-title-${todo.id}`}
                                className="block text-xs font-medium text-slate-600 mb-1"
                              >
                                Title
                              </label>
                              <input
                                id={`edit-title-${todo.id}`}
                                type="text"
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                maxLength={200}
                                className="w-full px-3 py-2 text-sm font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
                              />
                            </div>
                            <div>
                              <label
                                htmlFor={`edit-desc-${todo.id}`}
                                className="block text-xs font-medium text-slate-600 mb-1"
                              >
                                Description
                              </label>
                              <textarea
                                id={`edit-desc-${todo.id}`}
                                rows={2}
                                value={editDescription}
                                onChange={(e) => setEditDescription(e.target.value)}
                                maxLength={5000}
                                className="w-full px-3 py-2 text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
                              />
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={isSaving || !editTitle.trim()}
                                onClick={() => void handleSaveEdit(todo.id)}
                                className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors"
                              >
                                {isSaving ? 'Saving...' : 'Save'}
                              </button>
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={cancelEditing}
                                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start gap-3">
                            <button
                              type="button"
                              onClick={() => void handleToggleCompleted(todo)}
                              aria-label={
                                todo.completed
                                  ? `Mark "${todo.title}" as active`
                                  : `Mark "${todo.title}" as complete`
                              }
                              aria-pressed={todo.completed}
                              className="w-10 h-10 -ml-2 -mt-1.5 flex items-center justify-center rounded-lg hover:bg-slate-100 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                            >
                              <span
                                className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors ${
                                  todo.completed
                                    ? 'bg-emerald-600 border-emerald-600 text-white'
                                    : 'bg-white border-slate-300 text-transparent hover:border-slate-400'
                                }`}
                              >
                                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                              </span>
                            </button>

                            <div className="flex-1 min-w-0">
                              <div
                                className={`text-[15px] font-medium leading-snug break-words ${
                                  todo.completed
                                    ? 'line-through text-slate-400'
                                    : 'text-slate-900'
                                }`}
                              >
                                {todo.title}
                              </div>

                              {todo.description && (
                                <p
                                  className={`mt-1 text-sm leading-relaxed break-words ${
                                    todo.completed ? 'text-slate-400' : 'text-slate-600'
                                  }`}
                                >
                                  {todo.description}
                                </p>
                              )}

                              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                                <span className="font-mono">#{todo.id}</span>
                                <span aria-hidden="true">·</span>
                                <span
                                  className={
                                    todo.completed ? 'text-emerald-700 font-medium' : ''
                                  }
                                >
                                  {todo.completed ? 'Completed' : 'Active'}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>Updated {formatTimestamp(todo.updatedAt)}</span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => startEditing(todo)}
                                aria-label={`Edit "${todo.title}"`}
                                className="w-10 h-10 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => void handleDeleteTodo(todo.id)}
                                aria-label={`Delete "${todo.title}"`}
                                className="w-10 h-10 flex items-center justify-center text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50"
                              >
                                <Trash2 className="w-4 h-4" />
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
    </div>
  );
}

export default App;
