export type TodoPriority = 'urgent' | 'high' | 'medium' | 'low';
export type TagColor = 'slate' | 'blue' | 'emerald' | 'amber' | 'rose' | 'violet';

export interface TodoTag {
  name: string;
  color: TagColor;
}

export interface TodoLink {
  url: string;
  label: string;
}

export interface Todo {
  id: number;
  title: string;
  description: string;
  completed: boolean;
  priority: TodoPriority;
  tags: TodoTag[];
  links: TodoLink[];
  position: number;
  dueAt: string | null;
  reminderAt: string | null;
  authorUid: string | null;
  insertedAt: string;
  updatedAt: string;
}

export type TodoFilter = 'all' | 'active' | 'completed' | 'upcoming' | 'overdue';
export type TodoGroupBy = 'none' | 'priority' | 'tag' | 'status';
export type TodoSortBy = 'manual' | 'priority' | 'dueDate' | 'newest';
export type ActiveTab = 'workspace' | 'api';
export type ThemeMode = 'light' | 'dark';

export type SyncEvent =
  | { type: 'presence:update'; activeCount: number }
  | { type: 'todo:created'; todo: Todo }
  | { type: 'todo:updated'; todo: Todo }
  | { type: 'todo:deleted'; id: number }
  | { type: 'todos:reordered'; orderedIds: number[] }
  | { type: 'todos:cleared'; deletedCount: number }
  | { type: 'todos:batch-updated'; todos: Todo[] }
  | { type: 'todos:batch-deleted'; deletedIds: number[] };
