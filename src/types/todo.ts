export interface Todo {
  id: number;
  title: string;
  description: string;
  completed: boolean;
  position: number;
  authorUid: string | null;
  insertedAt: string;
  updatedAt: string;
}

export type TodoFilter = 'all' | 'active' | 'completed';
export type ActiveTab = 'workspace' | 'api';
export type ThemeMode = 'light' | 'dark';

export type SyncEvent =
  | { type: 'presence:update'; activeCount: number }
  | { type: 'todo:created'; todo: Todo }
  | { type: 'todo:updated'; todo: Todo }
  | { type: 'todo:deleted'; id: number }
  | { type: 'todos:reordered'; orderedIds: number[] }
  | { type: 'todos:cleared'; deletedCount: number };
