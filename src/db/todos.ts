import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, lt, lte, min, or } from 'drizzle-orm';
import { db } from './index.ts';
import {
  todos,
  users,
  type TagColor,
  type TodoLink,
  type TodoPriority,
  type TodoRecord,
  type TodoTag,
} from './schema.ts';

export const VALID_PRIORITIES: readonly TodoPriority[] = ['urgent', 'high', 'medium', 'low'];
export const VALID_TAG_COLORS: readonly TagColor[] = [
  'slate',
  'blue',
  'emerald',
  'amber',
  'rose',
  'violet',
];

export interface TodoDto {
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

function normalizePriority(raw: unknown): TodoPriority {
  if (typeof raw === 'string' && (VALID_PRIORITIES as readonly string[]).includes(raw)) {
    return raw as TodoPriority;
  }
  return 'medium';
}

function normalizeTagColor(raw: unknown): TagColor {
  if (typeof raw === 'string' && (VALID_TAG_COLORS as readonly string[]).includes(raw)) {
    return raw as TagColor;
  }
  return 'blue';
}

function normalizeTags(raw: unknown): TodoTag[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const normalized: TodoTag[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as { name?: unknown; color?: unknown };
    if (typeof candidate.name !== 'string') continue;
    const name = candidate.name.trim().slice(0, 24);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push({
      name,
      color: normalizeTagColor(candidate.color),
    });
    if (normalized.length >= 8) break;
  }
  return normalized;
}

function normalizeLinks(raw: unknown): TodoLink[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const normalized: TodoLink[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as { url?: unknown; label?: unknown };
    if (typeof candidate.url !== 'string') continue;
    const trimmedUrl = candidate.url.trim().slice(0, 2048);
    if (!trimmedUrl) continue;
    try {
      const parsed = new URL(trimmedUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      if (!parsed.hostname) continue;
      const safeUrl = parsed.toString();
      if (seen.has(safeUrl)) continue;
      seen.add(safeUrl);
      const label =
        typeof candidate.label === 'string' ? candidate.label.trim().slice(0, 60) : '';
      normalized.push({ url: safeUrl, label });
      if (normalized.length >= 8) break;
    } catch {
      continue;
    }
  }
  return normalized;
}

export function serializeTodo(row: TodoRecord): TodoDto {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    completed: row.completed,
    priority: normalizePriority(row.priority),
    tags: normalizeTags(row.tags),
    links: normalizeLinks(row.links),
    position: row.position,
    dueAt: row.dueAt ? row.dueAt.toISOString() : null,
    reminderAt: row.reminderAt ? row.reminderAt.toISOString() : null,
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

export async function listTodos(filters?: {
  status?: string;
  priority?: string;
  tag?: string;
  q?: string;
}): Promise<TodoDto[]> {
  try {
    const conditions = [];
    const now = new Date();

    if (filters?.status === 'active') {
      conditions.push(eq(todos.completed, false));
    } else if (filters?.status === 'completed') {
      conditions.push(eq(todos.completed, true));
    } else if (filters?.status === 'overdue') {
      conditions.push(eq(todos.completed, false));
      conditions.push(isNotNull(todos.dueAt));
      conditions.push(lt(todos.dueAt, now));
    } else if (filters?.status === 'upcoming') {
      const next24h = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      conditions.push(eq(todos.completed, false));
      conditions.push(isNotNull(todos.dueAt));
      conditions.push(gte(todos.dueAt, now));
      conditions.push(lte(todos.dueAt, next24h));
    }

    if (
      filters?.priority &&
      (VALID_PRIORITIES as readonly string[]).includes(filters.priority)
    ) {
      conditions.push(eq(todos.priority, filters.priority));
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

    const serialized = rows.map(serializeTodo);

    const tagFilter = filters?.tag?.trim().toLowerCase();
    if (tagFilter) {
      return serialized.filter((todo) =>
        todo.tags.some((t) => t.name.toLowerCase() === tagFilter),
      );
    }

    return serialized;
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
  priority?: TodoPriority;
  tags?: TodoTag[];
  links?: TodoLink[];
  dueAt?: Date | null;
  reminderAt?: Date | null;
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
        priority: input.priority ?? 'medium',
        tags: input.tags ?? [],
        links: input.links ?? [],
        position: nextPosition,
        dueAt: input.dueAt ?? null,
        reminderAt: input.reminderAt ?? null,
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
    priority?: TodoPriority;
    tags?: TodoTag[];
    links?: TodoLink[];
    dueAt?: Date | null;
    reminderAt?: Date | null;
  },
): Promise<TodoDto | null> {
  try {
    const updateValues: Partial<typeof todos.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (patch.title !== undefined) updateValues.title = patch.title;
    if (patch.description !== undefined) updateValues.description = patch.description;
    if (patch.completed !== undefined) updateValues.completed = patch.completed;
    if (patch.priority !== undefined) updateValues.priority = patch.priority;
    if (patch.tags !== undefined) updateValues.tags = patch.tags;
    if (patch.links !== undefined) updateValues.links = patch.links;
    if (patch.dueAt !== undefined) updateValues.dueAt = patch.dueAt;
    if (patch.reminderAt !== undefined) updateValues.reminderAt = patch.reminderAt;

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

export async function batchUpdateTodos(
  ids: number[],
  operation:
    | { action: 'complete' }
    | { action: 'reopen' }
    | { action: 'priority'; priority: TodoPriority }
    | { action: 'add-tag'; tag: TodoTag }
    | { action: 'remove-tag'; tagName: string },
): Promise<TodoDto[]> {
  if (ids.length === 0) return [];
  try {
    return await db.transaction(async (tx) => {
      const now = new Date();

      if (operation.action === 'complete' || operation.action === 'reopen') {
        const rows = await tx
          .update(todos)
          .set({ completed: operation.action === 'complete', updatedAt: now })
          .where(inArray(todos.id, ids))
          .returning();
        return rows.map(serializeTodo);
      }

      if (operation.action === 'priority') {
        const rows = await tx
          .update(todos)
          .set({ priority: operation.priority, updatedAt: now })
          .where(inArray(todos.id, ids))
          .returning();
        return rows.map(serializeTodo);
      }

      const existingRows = await tx
        .select()
        .from(todos)
        .where(inArray(todos.id, ids));

      const updatedRows: TodoDto[] = [];
      for (const row of existingRows) {
        const currentTags = normalizeTags(row.tags);
        let nextTags: TodoTag[];

        if (operation.action === 'add-tag') {
          const targetKey = operation.tag.name.toLowerCase();
          const hasTag = currentTags.some((t) => t.name.toLowerCase() === targetKey);
          if (hasTag) {
            nextTags = currentTags.map((t) =>
              t.name.toLowerCase() === targetKey ? operation.tag : t,
            );
          } else {
            nextTags = [...currentTags, operation.tag].slice(0, 8);
          }
        } else {
          const removeKey = operation.tagName.trim().toLowerCase();
          nextTags = currentTags.filter((t) => t.name.toLowerCase() !== removeKey);
        }

        const saved = await tx
          .update(todos)
          .set({ tags: nextTags, updatedAt: now })
          .where(eq(todos.id, row.id))
          .returning();
        if (saved[0]) {
          updatedRows.push(serializeTodo(saved[0]));
        }
      }

      return updatedRows;
    });
  } catch (error) {
    console.error('Failed to batch update todos:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function batchDeleteTodos(ids: number[]): Promise<number[]> {
  if (ids.length === 0) return [];
  try {
    const rows = await db
      .delete(todos)
      .where(inArray(todos.id, ids))
      .returning({ id: todos.id });
    return rows.map((r) => r.id);
  } catch (error) {
    console.error('Failed to batch delete todos:', error);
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
