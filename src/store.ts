// In-memory store replacing PostgreSQL / Ecto (Todos.Repo & Todos.Todo)

export interface Todo {
  id: number;
  title: string;
  description: string;
  insertedAt: string;
  updatedAt: string;
}

export interface TodoJson {
  title: string;
  description: string;
}

const now = new Date().toISOString();

const todosStore: Todo[] = [
  {
    id: 1,
    title: 'Something I need to do',
    description: 'List of steps I need to complete',
    insertedAt: now,
    updatedAt: now,
  },
];

export function listTodos(): Todo[] {
  return [...todosStore];
}

export function getTodoById(id: number): Todo | undefined {
  return todosStore.find((todo) => todo.id === id);
}

export function serializeTodo(todo: Todo): TodoJson {
  return {
    title: todo.title,
    description: todo.description,
  };
}
