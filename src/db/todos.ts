import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  lt,
  lte,
  min,
  or,
} from 'drizzle-orm';
import { db } from './index.ts';
import {
  todoActivities,
  todoComments,
  todos,
  users,
  webhookSubscriptions,
  type TagColor,
  type TodoActivityRecord,
  type TodoCommentRecord,
  type TodoLink,
  type TodoPriority,
  type TodoRecord,
  type TodoRecurrence,
  type TodoSubtask,
  type TodoTag,
  type WebhookSubscriptionRecord,
} from './schema.ts';

export const VALID_PRIORITIES: readonly TodoPriority[] = ['urgent', 'high', 'medium', 'low'];
export const VALID_RECURRENCES: readonly TodoRecurrence[] = [
  'daily',
  'weekdays',
  'weekly',
  'monthly',
];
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
  recurrence: TodoRecurrence | null;
  tags: TodoTag[];
  links: TodoLink[];
  subtasks: TodoSubtask[];
  estimatedMinutes: number;
  actualMinutes: number;
  commentCount: number;
  position: number;
  dueAt: string | null;
  reminderAt: string | null;
  authorUid: string | null;
  insertedAt: string;
  updatedAt: string;
}

export interface TodoCommentDto {
  id: number;
  todoId: number;
  authorName: string;
  authorUid: string | null;
  body: string;
  createdAt: string;
}

export interface TodoActivityDto {
  id: number;
  todoId: number;
  actorName: string;
  actorUid: string | null;
  action: string;
  summary: string;
  createdAt: string;
}

export interface WebhookSubscriptionDto {
  id: number;
  url: string;
  secret: string;
  eventType: string;
  insertedAt: string;
}

function normalizePriority(raw: unknown): TodoPriority {
  if (typeof raw === 'string' && (VALID_PRIORITIES as readonly string[]).includes(raw)) {
    return raw as TodoPriority;
  }
  return 'medium';
}

function normalizeRecurrence(raw: unknown): TodoRecurrence | null {
  if (typeof raw === 'string' && (VALID_RECURRENCES as readonly string[]).includes(raw)) {
    return raw as TodoRecurrence;
  }
  return null;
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

function normalizeSubtasks(raw: unknown): TodoSubtask[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const normalized: TodoSubtask[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const candidate = item as { id?: unknown; title?: unknown; completed?: unknown };
    if (typeof candidate.title !== 'string') continue;
    const title = candidate.title.trim().slice(0, 160);
    if (!title) continue;
    const rawId =
      typeof candidate.id === 'string' && candidate.id.trim().length > 0
        ? candidate.id.trim().slice(0, 64)
        : `sub-${i + 1}`;
    const id = seen.has(rawId) ? `${rawId}-${i + 1}` : rawId;
    seen.add(id);
    normalized.push({
      id,
      title,
      completed: Boolean(candidate.completed),
    });
    if (normalized.length >= 25) break;
  }
  return normalized;
}

export function advanceDateByRecurrence(base: Date, recurrence: TodoRecurrence): Date {
  const next = new Date(base.getTime());
  if (recurrence === 'daily') {
    next.setDate(next.getDate() + 1);
    return next;
  }
  if (recurrence === 'weekdays') {
    do {
      next.setDate(next.getDate() + 1);
    } while (next.getDay() === 0 || next.getDay() === 6);
    return next;
  }
  if (recurrence === 'weekly') {
    next.setDate(next.getDate() + 7);
    return next;
  }
  const targetDay = next.getDate();
  next.setDate(1);
  next.setMonth(next.getMonth() + 1);
  const maxDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(targetDay, maxDay));
  return next;
}

function buildNextRecurringDates(
  existing: TodoRecord,
  recurrence: TodoRecurrence,
  now: Date,
): { dueAt: Date | null; reminderAt: Date | null } {
  let nextDue: Date | null = null;
  if (existing.dueAt) {
    const baseDue =
      existing.dueAt.getTime() >= now.getTime()
        ? new Date(existing.dueAt.getTime())
        : new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
            existing.dueAt.getHours(),
            existing.dueAt.getMinutes(),
            existing.dueAt.getSeconds(),
          );
    nextDue = advanceDateByRecurrence(baseDue, recurrence);
  }

  let nextReminder: Date | null = null;
  if (existing.reminderAt) {
    if (existing.dueAt && nextDue) {
      const leadMs = existing.dueAt.getTime() - existing.reminderAt.getTime();
      nextReminder = new Date(nextDue.getTime() - leadMs);
    } else {
      const baseRem =
        existing.reminderAt.getTime() >= now.getTime()
          ? new Date(existing.reminderAt.getTime())
          : new Date(
              now.getFullYear(),
              now.getMonth(),
              now.getDate(),
              existing.reminderAt.getHours(),
              existing.reminderAt.getMinutes(),
              existing.reminderAt.getSeconds(),
            );
      nextReminder = advanceDateByRecurrence(baseRem, recurrence);
    }
  }

  return { dueAt: nextDue, reminderAt: nextReminder };
}

export function serializeTodo(row: TodoRecord, commentCount = 0): TodoDto {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    completed: row.completed,
    priority: normalizePriority(row.priority),
    recurrence: normalizeRecurrence(row.recurrence),
    tags: normalizeTags(row.tags),
    links: normalizeLinks(row.links),
    subtasks: normalizeSubtasks(row.subtasks),
    estimatedMinutes: typeof row.estimatedMinutes === 'number' ? row.estimatedMinutes : 0,
    actualMinutes: typeof row.actualMinutes === 'number' ? row.actualMinutes : 0,
    commentCount,
    position: row.position,
    dueAt: row.dueAt ? row.dueAt.toISOString() : null,
    reminderAt: row.reminderAt ? row.reminderAt.toISOString() : null,
    authorUid: row.authorUid ?? null,
    insertedAt: row.insertedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function serializeComment(row: TodoCommentRecord): TodoCommentDto {
  return {
    id: row.id,
    todoId: row.todoId,
    authorName: row.authorName,
    authorUid: row.authorUid ?? null,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
  };
}

export function serializeActivity(row: TodoActivityRecord): TodoActivityDto {
  return {
    id: row.id,
    todoId: row.todoId,
    actorName: row.actorName,
    actorUid: row.actorUid ?? null,
    action: row.action,
    summary: row.summary,
    createdAt: row.createdAt.toISOString(),
  };
}

export function serializeWebhook(row: WebhookSubscriptionRecord): WebhookSubscriptionDto {
  return {
    id: row.id,
    url: row.url,
    secret: row.secret,
    eventType: row.eventType,
    insertedAt: row.insertedAt.toISOString(),
  };
}

async function getCommentCountMap(todoIds?: number[]): Promise<Map<number, number>> {
  const query = db
    .select({
      todoId: todoComments.todoId,
      total: count(),
    })
    .from(todoComments);

  const rows =
    todoIds && todoIds.length > 0
      ? await query.where(inArray(todoComments.todoId, todoIds)).groupBy(todoComments.todoId)
      : await query.groupBy(todoComments.todoId);

  const map = new Map<number, number>();
  for (const row of rows) {
    map.set(row.todoId, Number(row.total) || 0);
  }
  return map;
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

    const commentMap = await getCommentCountMap();
    const serialized = rows.map((row) =>
      serializeTodo(row, commentMap.get(row.id) ?? 0),
    );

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
    if (!rows[0]) return null;
    const countMap = await getCommentCountMap([id]);
    return serializeTodo(rows[0], countMap.get(id) ?? 0);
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
  recurrence?: TodoRecurrence | null;
  tags?: TodoTag[];
  links?: TodoLink[];
  subtasks?: TodoSubtask[];
  estimatedMinutes?: number;
  actualMinutes?: number;
  dueAt?: Date | null;
  reminderAt?: Date | null;
  authorUid?: string | null;
  actorName?: string;
}): Promise<TodoDto> {
  try {
    return await db.transaction(async (tx) => {
      const now = new Date();
      const minResult = await tx.select({ minPos: min(todos.position) }).from(todos);
      const currentMin = minResult[0]?.minPos;
      const nextPosition = typeof currentMin === 'number' ? currentMin - 1 : 0;

      const rows = await tx
        .insert(todos)
        .values({
          title: input.title,
          description: input.description,
          completed: input.completed ?? false,
          priority: input.priority ?? 'medium',
          recurrence: input.recurrence ?? null,
          tags: input.tags ?? [],
          links: input.links ?? [],
          subtasks: input.subtasks ?? [],
          estimatedMinutes: input.estimatedMinutes ?? 0,
          actualMinutes: input.actualMinutes ?? 0,
          position: nextPosition,
          dueAt: input.dueAt ?? null,
          reminderAt: input.reminderAt ?? null,
          authorUid: input.authorUid ?? null,
          insertedAt: now,
          updatedAt: now,
        })
        .returning();

      const created = rows[0];
      await tx.insert(todoActivities).values({
        todoId: created.id,
        actorName: input.actorName || 'Workspace member',
        actorUid: input.authorUid ?? null,
        action: 'created',
        summary: 'Created task',
        createdAt: now,
      });

      const dto = serializeTodo(created, 0);
      void triggerWebhooks('todo:created', dto);
      return dto;
    });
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
    recurrence?: TodoRecurrence | null;
    tags?: TodoTag[];
    links?: TodoLink[];
    subtasks?: TodoSubtask[];
    estimatedMinutes?: number;
    actualMinutes?: number;
    dueAt?: Date | null;
    reminderAt?: Date | null;
  },
  actor?: { name: string; uid: string | null },
): Promise<{
  todo: TodoDto;
  nextOccurrence: TodoDto | null;
  activity: TodoActivityDto | null;
} | null> {
  try {
    return await db.transaction(async (tx) => {
      const existingRows = await tx
        .select()
        .from(todos)
        .where(eq(todos.id, id))
        .limit(1);
      const existing = existingRows[0];
      if (!existing) return null;

      const now = new Date();
      const updateValues: Partial<typeof todos.$inferInsert> = {
        updatedAt: now,
      };
      if (patch.title !== undefined) updateValues.title = patch.title;
      if (patch.description !== undefined) updateValues.description = patch.description;
      if (patch.completed !== undefined) updateValues.completed = patch.completed;
      if (patch.priority !== undefined) updateValues.priority = patch.priority;
      if (patch.recurrence !== undefined) updateValues.recurrence = patch.recurrence;
      if (patch.tags !== undefined) updateValues.tags = patch.tags;
      if (patch.links !== undefined) updateValues.links = patch.links;
      if (patch.subtasks !== undefined) updateValues.subtasks = patch.subtasks;
      if (patch.estimatedMinutes !== undefined) updateValues.estimatedMinutes = patch.estimatedMinutes;
      if (patch.actualMinutes !== undefined) updateValues.actualMinutes = patch.actualMinutes;
      if (patch.dueAt !== undefined) updateValues.dueAt = patch.dueAt;
      if (patch.reminderAt !== undefined) updateValues.reminderAt = patch.reminderAt;

      const updatedRows = await tx
        .update(todos)
        .set(updateValues)
        .where(eq(todos.id, id))
        .returning();

      const updated = updatedRows[0];
      if (!updated) return null;

      const changeNotes: string[] = [];
      let actionType = 'edited';

      if (patch.completed !== undefined && patch.completed !== existing.completed) {
        if (patch.completed) {
          actionType = 'completed';
          changeNotes.push('Marked task complete');
        } else {
          actionType = 'reopened';
          changeNotes.push('Reopened task');
        }
      }
      if (patch.title !== undefined && patch.title !== existing.title) {
        changeNotes.push(`Renamed task to "${patch.title}"`);
      }
      if (patch.priority !== undefined && patch.priority !== existing.priority) {
        changeNotes.push(`Set priority to ${patch.priority}`);
      }
      if (patch.recurrence !== undefined && patch.recurrence !== existing.recurrence) {
        changeNotes.push(
          patch.recurrence ? `Set repeat to ${patch.recurrence}` : 'Cleared repeat schedule',
        );
      }
      if (patch.description !== undefined && patch.description !== existing.description) {
        changeNotes.push('Updated notes');
      }
      if (patch.subtasks !== undefined) {
        const doneCount = patch.subtasks.filter((s) => s.completed).length;
        changeNotes.push(
          `Updated checklist (${doneCount}/${patch.subtasks.length} steps done)`,
        );
      }
      if (patch.estimatedMinutes !== undefined && patch.estimatedMinutes !== existing.estimatedMinutes) {
        changeNotes.push(`Set estimate to ${patch.estimatedMinutes}m`);
      }
      if (patch.actualMinutes !== undefined && patch.actualMinutes !== existing.actualMinutes) {
        changeNotes.push(`Logged ${patch.actualMinutes}m actual time`);
      }
      if (patch.tags !== undefined) {
        changeNotes.push(`Updated tags (${patch.tags.length})`);
      }
      if (patch.links !== undefined) {
        changeNotes.push(`Updated links (${patch.links.length})`);
      }
      if (patch.dueAt !== undefined) {
        changeNotes.push(patch.dueAt ? 'Updated due date' : 'Cleared due date');
      }
      if (patch.reminderAt !== undefined) {
        changeNotes.push(patch.reminderAt ? 'Updated reminder' : 'Cleared reminder');
      }

      let recordedActivity: TodoActivityDto | null = null;
      if (changeNotes.length > 0) {
        const actRows = await tx
          .insert(todoActivities)
          .values({
            todoId: id,
            actorName: actor?.name || 'Workspace member',
            actorUid: actor?.uid ?? null,
            action: actionType,
            summary: changeNotes.slice(0, 3).join(' · '),
            createdAt: now,
          })
          .returning();
        if (actRows[0]) {
          recordedActivity = serializeActivity(actRows[0]);
        }
      }

      let nextOccurrence: TodoDto | null = null;
      const effectiveRecurrence = normalizeRecurrence(updated.recurrence);
      const becameCompleted = !existing.completed && updated.completed;

      if (becameCompleted && effectiveRecurrence) {
        const minResult = await tx.select({ minPos: min(todos.position) }).from(todos);
        const currentMin = minResult[0]?.minPos;
        const nextPosition = typeof currentMin === 'number' ? currentMin - 1 : 0;
        const dates = buildNextRecurringDates(updated, effectiveRecurrence, now);
        const resetSubtasks = normalizeSubtasks(updated.subtasks).map((sub) => ({
          ...sub,
          completed: false,
        }));

        const spawnedRows = await tx
          .insert(todos)
          .values({
            title: updated.title,
            description: updated.description,
            completed: false,
            priority: updated.priority,
            recurrence: effectiveRecurrence,
            tags: normalizeTags(updated.tags),
            links: normalizeLinks(updated.links),
            subtasks: resetSubtasks,
            estimatedMinutes: updated.estimatedMinutes,
            actualMinutes: 0,
            position: nextPosition,
            dueAt: dates.dueAt,
            reminderAt: dates.reminderAt,
            authorUid: updated.authorUid,
            insertedAt: now,
            updatedAt: now,
          })
          .returning();

        if (spawnedRows[0]) {
          await tx.insert(todoActivities).values({
            todoId: spawnedRows[0].id,
            actorName: actor?.name || 'Workspace member',
            actorUid: actor?.uid ?? null,
            action: 'created',
            summary: `Spawned ${effectiveRecurrence} occurrence from #${id}`,
            createdAt: now,
          });
          nextOccurrence = serializeTodo(spawnedRows[0], 0);
          void triggerWebhooks('todo:created', nextOccurrence);
        }
      }

      const countRows = await tx
        .select({ total: count() })
        .from(todoComments)
        .where(eq(todoComments.todoId, id));
      const commentTotal = Number(countRows[0]?.total) || 0;

      const todoDto = serializeTodo(updated, commentTotal);
      void triggerWebhooks('todo:updated', todoDto);

      return {
        todo: todoDto,
        nextOccurrence,
        activity: recordedActivity,
      };
    });
  } catch (error) {
    console.error('Failed to update todo:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function getTodoTimeline(
  todoId: number,
): Promise<{ comments: TodoCommentDto[]; activities: TodoActivityDto[] } | null> {
  try {
    const existing = await db
      .select({ id: todos.id })
      .from(todos)
      .where(eq(todos.id, todoId))
      .limit(1);
    if (!existing[0]) return null;

    const [commentRows, activityRows] = await Promise.all([
      db
        .select()
        .from(todoComments)
        .where(eq(todoComments.todoId, todoId))
        .orderBy(asc(todoComments.createdAt), asc(todoComments.id)),
      db
        .select()
        .from(todoActivities)
        .where(eq(todoActivities.todoId, todoId))
        .orderBy(desc(todoActivities.createdAt), desc(todoActivities.id))
        .limit(80),
    ]);

    return {
      comments: commentRows.map(serializeComment),
      activities: activityRows.map(serializeActivity),
    };
  } catch (error) {
    console.error('Failed to fetch todo timeline:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function addTodoComment(
  todoId: number,
  input: { body: string; authorName: string; authorUid: string | null },
): Promise<{
  comment: TodoCommentDto;
  activity: TodoActivityDto;
  commentCount: number;
} | null> {
  try {
    return await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: todos.id })
        .from(todos)
        .where(eq(todos.id, todoId))
        .limit(1);
      if (!existing[0]) return null;

      const now = new Date();
      const inserted = await tx
        .insert(todoComments)
        .values({
          todoId,
          body: input.body,
          authorName: input.authorName,
          authorUid: input.authorUid,
          createdAt: now,
        })
        .returning();

      const comment = serializeComment(inserted[0]);
      const snippet =
        input.body.length > 72 ? `${input.body.slice(0, 69)}...` : input.body;

      const actRows = await tx
        .insert(todoActivities)
        .values({
          todoId,
          actorName: input.authorName,
          actorUid: input.authorUid,
          action: 'commented',
          summary: `Commented: "${snippet}"`,
          createdAt: now,
        })
        .returning();

      const countRows = await tx
        .select({ total: count() })
        .from(todoComments)
        .where(eq(todoComments.todoId, todoId));

      const commentCount = Number(countRows[0]?.total) || 1;
      const activity = serializeActivity(actRows[0]);
      void triggerWebhooks('todo:commented', { todoId, comment, activity, commentCount });

      return {
        comment,
        activity,
        commentCount,
      };
    });
  } catch (error) {
    console.error('Failed to add comment:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function deleteTodoComment(
  todoId: number,
  commentId: number,
): Promise<{ deleted: boolean; commentCount: number } | null> {
  try {
    return await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: todos.id })
        .from(todos)
        .where(eq(todos.id, todoId))
        .limit(1);
      if (!existing[0]) return null;

      const deletedRows = await tx
        .delete(todoComments)
        .where(and(eq(todoComments.id, commentId), eq(todoComments.todoId, todoId)))
        .returning({ id: todoComments.id });

      const countRows = await tx
        .select({ total: count() })
        .from(todoComments)
        .where(eq(todoComments.todoId, todoId));

      const commentCount = Number(countRows[0]?.total) || 0;
      const deleted = deletedRows.length > 0;
      if (deleted) {
        void triggerWebhooks('todo:comment-deleted', { todoId, commentId, commentCount });
      }

      return {
        deleted,
        commentCount,
      };
    });
  } catch (error) {
    console.error('Failed to delete comment:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function logTodoActivity(
  todoId: number,
  input: {
    action: string;
    summary: string;
    actorName: string;
    actorUid: string | null;
  },
): Promise<TodoActivityDto | null> {
  try {
    return await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: todos.id })
        .from(todos)
        .where(eq(todos.id, todoId))
        .limit(1);
      if (!existing[0]) return null;

      const rows = await tx
        .insert(todoActivities)
        .values({
          todoId,
          action: input.action,
          summary: input.summary,
          actorName: input.actorName,
          actorUid: input.actorUid,
          createdAt: new Date(),
        })
        .returning();

      const activity = rows[0] ? serializeActivity(rows[0]) : null;
      if (activity) {
        void triggerWebhooks('todo:activity', { todoId, activity });
      }
      return activity;
    });
  } catch (error) {
    console.error('Failed to record task activity:', error);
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
  actor?: { name: string; uid: string | null },
): Promise<{ todos: TodoDto[]; createdTodos: TodoDto[] }> {
  if (ids.length === 0) return { todos: [], createdTodos: [] };
  try {
    return await db.transaction(async (tx) => {
      const now = new Date();
      const commentMap = await getCommentCountMap(ids);
      const actorName = actor?.name || 'Workspace member';
      const actorUid = actor?.uid ?? null;

      if (operation.action === 'complete') {
        const existingRows = await tx
          .select()
          .from(todos)
          .where(inArray(todos.id, ids));

        const recurringToSpawn = existingRows.filter(
          (row) => !row.completed && normalizeRecurrence(row.recurrence) !== null,
        );

        const updatedRows = await tx
          .update(todos)
          .set({ completed: true, updatedAt: now })
          .where(inArray(todos.id, ids))
          .returning();

        for (const row of existingRows) {
          if (!row.completed) {
            await tx.insert(todoActivities).values({
              todoId: row.id,
              actorName,
              actorUid,
              action: 'completed',
              summary: 'Marked complete (batch)',
              createdAt: now,
            });
          }
        }

        const createdTodos: TodoDto[] = [];
        if (recurringToSpawn.length > 0) {
          const minResult = await tx.select({ minPos: min(todos.position) }).from(todos);
          let nextPos =
            typeof minResult[0]?.minPos === 'number' ? minResult[0].minPos - 1 : 0;

          for (const source of recurringToSpawn) {
            const recurrence = normalizeRecurrence(source.recurrence)!;
            const dates = buildNextRecurringDates(source, recurrence, now);
            const resetSubtasks = normalizeSubtasks(source.subtasks).map((sub) => ({
              ...sub,
              completed: false,
            }));

            const spawned = await tx
              .insert(todos)
              .values({
                title: source.title,
                description: source.description,
                completed: false,
                priority: source.priority,
                recurrence,
                tags: normalizeTags(source.tags),
                links: normalizeLinks(source.links),
                subtasks: resetSubtasks,
                estimatedMinutes: source.estimatedMinutes,
                actualMinutes: 0,
                position: nextPos--,
                dueAt: dates.dueAt,
                reminderAt: dates.reminderAt,
                authorUid: source.authorUid,
                insertedAt: now,
                updatedAt: now,
              })
              .returning();

            if (spawned[0]) {
              await tx.insert(todoActivities).values({
                todoId: spawned[0].id,
                actorName,
                actorUid,
                action: 'created',
                summary: `Spawned ${recurrence} occurrence from #${source.id}`,
                createdAt: now,
              });
              const spawnedDto = serializeTodo(spawned[0], 0);
              createdTodos.push(spawnedDto);
              void triggerWebhooks('todo:created', spawnedDto);
            }
          }
        }

        const batchDtos = updatedRows.map((r) => serializeTodo(r, commentMap.get(r.id) ?? 0));
        for (const dto of batchDtos) {
          void triggerWebhooks('todo:updated', dto);
        }

        return {
          todos: batchDtos,
          createdTodos,
        };
      }

      if (operation.action === 'reopen') {
        const rows = await tx
          .update(todos)
          .set({ completed: false, updatedAt: now })
          .where(inArray(todos.id, ids))
          .returning();
        for (const r of rows) {
          await tx.insert(todoActivities).values({
            todoId: r.id,
            actorName,
            actorUid,
            action: 'reopened',
            summary: 'Reopened task (batch)',
            createdAt: now,
          });
        }
        const batchDtos = rows.map((r) => serializeTodo(r, commentMap.get(r.id) ?? 0));
        for (const dto of batchDtos) {
          void triggerWebhooks('todo:updated', dto);
        }
        return {
          todos: batchDtos,
          createdTodos: [],
        };
      }

      if (operation.action === 'priority') {
        const rows = await tx
          .update(todos)
          .set({ priority: operation.priority, updatedAt: now })
          .where(inArray(todos.id, ids))
          .returning();
        for (const r of rows) {
          await tx.insert(todoActivities).values({
            todoId: r.id,
            actorName,
            actorUid,
            action: 'edited',
            summary: `Set priority to ${operation.priority} (batch)`,
            createdAt: now,
          });
        }
        const batchDtos = rows.map((r) => serializeTodo(r, commentMap.get(r.id) ?? 0));
        for (const dto of batchDtos) {
          void triggerWebhooks('todo:updated', dto);
        }
        return {
          todos: batchDtos,
          createdTodos: [],
        };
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
          await tx.insert(todoActivities).values({
            todoId: row.id,
            actorName,
            actorUid,
            action: 'edited',
            summary:
              operation.action === 'add-tag'
                ? `Added tag "${operation.tag.name}" (batch)`
                : `Removed tag "${operation.tagName}" (batch)`,
            createdAt: now,
          });
          const dto = serializeTodo(saved[0], commentMap.get(row.id) ?? 0);
          updatedRows.push(dto);
          void triggerWebhooks('todo:updated', dto);
        }
      }

      return { todos: updatedRows, createdTodos: [] };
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
    const deletedIds = rows.map((r) => r.id);
    for (const id of deletedIds) {
      void triggerWebhooks('todo:deleted', { id });
    }
    return deletedIds;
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
    const deleted = rows.length > 0;
    if (deleted) {
      void triggerWebhooks('todo:deleted', { id });
    }
    return deleted;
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
    for (const r of rows) {
      void triggerWebhooks('todo:deleted', { id: r.id });
    }
    return rows.length;
  } catch (error) {
    console.error('Failed to clear completed todos:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function listWebhookSubscriptions(): Promise<WebhookSubscriptionDto[]> {
  try {
    const rows = await db.select().from(webhookSubscriptions).orderBy(desc(webhookSubscriptions.id));
    return rows.map(serializeWebhook);
  } catch (error) {
    console.error('Failed to list webhook subscriptions:', error);
    throw new Error('Database operation failed.', { cause: error });
  }
}

export async function createWebhookSubscription(input: {
  url: string;
  secret?: string;
  eventType?: string;
}): Promise<WebhookSubscriptionDto> {
  try {
    const rows = await db
      .insert(webhookSubscriptions)
      .values({
        url: input.url,
        secret: input.secret || '',
        eventType: input.eventType || 'all',
      })
      .returning();
    return serializeWebhook(rows[0]);
  } catch (error) {
    console.error('Failed to create webhook subscription:', error);
    throw new Error('Database operation failed.', { cause: error });
  }
}

export async function deleteWebhookSubscription(id: number): Promise<boolean> {
  try {
    const rows = await db
      .delete(webhookSubscriptions)
      .where(eq(webhookSubscriptions.id, id))
      .returning({ id: webhookSubscriptions.id });
    return rows.length > 0;
  } catch (error) {
    console.error('Failed to delete webhook subscription:', error);
    throw new Error('Database operation failed.', { cause: error });
  }
}

export async function triggerWebhooks(eventType: string, payload: unknown) {
  try {
    const subs = await db.select().from(webhookSubscriptions);
    const matching = subs.filter(
      (s) => s.eventType === 'all' || s.eventType === eventType || s.eventType === 'todo:event',
    );
    if (matching.length === 0) return;

    const body = JSON.stringify({ eventType, timestamp: new Date().toISOString(), payload });
    for (const sub of matching) {
      void fetch(sub.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sub.secret ? { 'X-Webhook-Secret': sub.secret } : {}),
        },
        body,
      }).catch((err) => {
        console.warn(`Webhook delivery failed to ${sub.url}:`, err instanceof Error ? err.message : err);
      });
    }
  } catch (error) {
    console.warn('Webhook trigger error:', error);
  }
}
