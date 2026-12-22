export interface Todo {
  id: number;
  title: string;
  description: string;
  completed: boolean;
  authorUid: string | null;
  insertedAt: string;
  updatedAt: string;
}

export type TodoFilter = 'all' | 'active' | 'completed';
export type ActiveTab = 'workspace' | 'api';
