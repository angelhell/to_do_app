import { and, asc, desc, eq, ilike, min, or } from 'drizzle-orm';
import { db } from './index.ts';
import { todos, users, type TodoRecord } from './schema.ts';

export interface TodoDto {
  id: number;
  title: string;
  description: string;
  completed: boolean;
  position: number;
  authorUid: string | null;
  insertedAt: string;
  updatedAt: string;
}

export function serializeTodo(row: TodoRecord): TodoDto {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    completed: row.completed,
    position: row.position,
    authorUid: row.authorUid ?? null,
    insertedAt: row.insertedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function upsertUser(uid: string, email: string, displayName?: string | null) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName ?? null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: displayName ?? null,
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function listTodos(filters?: { status?: string; q?: string }): Promise<TodoDto[]> {
  try {
    const conditions = [];

    if (filters?.status === 'active') {
      conditions.push(eq(todos.completed, false));
    } else if (filters?.status === 'completed') {
      conditions.push(eq(todos.completed, true));
    }

    const queryText = filters?.q?.trim();
    if (queryText) {
      const pattern = `%${queryText}%`;
      conditions.push(or(ilike(todos.title, pattern), ilike(todos.description, pattern)));
    }

    const rows = await db
      .select()
      .from(todos)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(todos.position), desc(todos.insertedAt), desc(todos.id));

    return rows.map(serializeTodo);
  } catch (error) {
    console.error('Failed to list todos:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function getTodoById(id: number): Promise<TodoDto | null> {
  try {
    const rows = await db.select().from(todos).where(eq(todos.id, id)).limit(1);
    return rows[0] ? serializeTodo(rows[0]) : null;
  } catch (error) {
    console.error('Failed to fetch todo by id:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function createTodo(input: {
  title: string;
  description: string;
  completed?: boolean;
  authorUid?: string | null;
}): Promise<TodoDto> {
  try {
    const now = new Date();
    const minResult = await db.select({ minPos: min(todos.position) }).from(todos);
    const currentMin = minResult[0]?.minPos;
    const nextPosition = typeof currentMin === 'number' ? currentMin - 1 : 0;

    const rows = await db
      .insert(todos)
      .values({
        title: input.title,
        description: input.description,
        completed: input.completed ?? false,
        position: nextPosition,
        authorUid: input.authorUid ?? null,
        insertedAt: now,
        updatedAt: now,
      })
      .returning();
    return serializeTodo(rows[0]);
  } catch (error) {
    console.error('Failed to create todo:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function updateTodo(
  id: number,
  patch: {
    title?: string;
    description?: string;
    completed?: boolean;
  },
): Promise<TodoDto | null> {
  try {
    const updateValues: Partial<typeof todos.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (patch.title !== undefined) updateValues.title = patch.title;
    if (patch.description !== undefined) updateValues.description = patch.description;
    if (patch.completed !== undefined) updateValues.completed = patch.completed;

    const rows = await db
      .update(todos)
      .set(updateValues)
      .where(eq(todos.id, id))
      .returning();

    return rows[0] ? serializeTodo(rows[0]) : null;
  } catch (error) {
    console.error('Failed to update todo:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function reorderTodos(orderedIds: number[]): Promise<number[]> {
  try {
    return await db.transaction(async (tx) => {
      const existingRows = await tx
        .select({ id: todos.id })
        .from(todos)
        .orderBy(asc(todos.position), desc(todos.insertedAt), desc(todos.id));

      const existingSet = new Set(existingRows.map((r) => r.id));
      const sanitizedOrder = orderedIds.filter((id) => existingSet.has(id));
      const seen = new Set(sanitizedOrder);

      for (const row of existingRows) {
        if (!seen.has(row.id)) {
          sanitizedOrder.push(row.id);
        }
      }

      for (let index = 0; index < sanitizedOrder.length; index++) {
        await tx
          .update(todos)
          .set({ position: index })
          .where(eq(todos.id, sanitizedOrder[index]));
      }

      return sanitizedOrder;
    });
  } catch (error) {
    console.error('Failed to reorder todos:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function deleteTodo(id: number): Promise<boolean> {
  try {
    const rows = await db.delete(todos).where(eq(todos.id, id)).returning({ id: todos.id });
    return rows.length > 0;
  } catch (error) {
    console.error('Failed to delete todo:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function clearCompletedTodos(): Promise<number> {
  try {
    const rows = await db
      .delete(todos)
      .where(eq(todos.completed, true))
      .returning({ id: todos.id });
    return rows.length;
  } catch (error) {
    console.error('Failed to clear completed todos:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}
