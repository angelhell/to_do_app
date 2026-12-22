export type TodoPriority = 'urgent' | 'high' | 'medium' | 'low';
export type TodoRecurrence = 'daily' | 'weekdays' | 'weekly' | 'monthly';
export type TagColor = 'slate' | 'blue' | 'emerald' | 'amber' | 'rose' | 'violet';

export interface TodoTag {
  name: string;
  color: TagColor;
}

export interface TodoLink {
  url: string;
  label: string;
}

export interface TodoSubtask {
  id: string;
  title: string;
  completed: boolean;
}

export interface TodoComment {
  id: number;
  todoId: number;
  authorName: string;
  authorUid: string | null;
  body: string;
  createdAt: string;
}

export interface TodoActivity {
  id: number;
  todoId: number;
  actorName: string;
  actorUid: string | null;
  action: string;
  summary: string;
  createdAt: string;
}

export interface WebhookSubscription {
  id: number;
  url: string;
  secret: string;
  eventType: string;
  insertedAt: string;
}

export interface Todo {
  id: number;
  title: string;
  description: string;
  completed: boolean;
  priority: TodoPriority;
  recurrence: TodoRecurrence | null;
  tags: TodoTag[];
  links: TodoLink[];
  subtasks: TodoSubtask[];
  estimatedMinutes: number;
  actualMinutes: number;
  blockedByIds: number[];
  commentCount?: number;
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
export type ActiveTab = 'workspace' | 'calendar' | 'notes' | 'analytics' | 'api';
export type ThemeMode = 'light' | 'dark';

export type SyncEvent =
  | { type: 'presence:update'; activeCount: number }
  | { type: 'todo:created'; todo: Todo }
  | { type: 'todo:updated'; todo: Todo }
  | { type: 'todo:deleted'; id: number }
  | { type: 'todos:reordered'; orderedIds: number[] }
  | { type: 'todos:cleared'; deletedCount: number }
  | { type: 'todos:batch-updated'; todos: Todo[] }
  | { type: 'todos:batch-deleted'; deletedIds: number[] }
  | {
      type: 'todo:commented';
      todoId: number;
      comment: TodoComment;
      activity: TodoActivity;
      commentCount: number;
    }
  | { type: 'todo:comment-deleted'; todoId: number; commentId: number; commentCount: number }
  | { type: 'todo:activity'; todoId: number; activity: TodoActivity };
