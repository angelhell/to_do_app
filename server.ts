import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI } from '@google/genai';
import {
  VALID_PRIORITIES,
  VALID_RECURRENCES,
  VALID_TAG_COLORS,
  addTodoComment,
  batchDeleteTodos,
  batchUpdateTodos,
  clearCompletedTodos,
  createTodo,
  createWebhookSubscription,
  deleteTodo,
  deleteTodoComment,
  deleteWebhookSubscription,
  getTodoById,
  getTodoTimeline,
  listTodos,
  listWebhookSubscriptions,
  logTodoActivity,
  reorderTodos,
  updateTodo,
  upsertUser,
  type TodoActivityDto,
  type TodoCommentDto,
  type TodoDto,
} from './src/db/todos.ts';
import type {
  TagColor,
  TodoLink,
  TodoPriority,
  TodoRecurrence,
  TodoSubtask,
  TodoTag,
} from './src/db/schema.ts';
import { optionalAuth, type AuthRequest } from './src/middleware/auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env['PORT']) || 3000;
const HOST = '0.0.0.0';
const IS_PROD = process.env['NODE_ENV'] === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

type SyncEvent =
  | { type: 'presence:update'; activeCount: number }
  | { type: 'todo:created'; todo: TodoDto }
  | { type: 'todo:updated'; todo: TodoDto }
  | { type: 'todo:deleted'; id: number }
  | { type: 'todos:reordered'; orderedIds: number[] }
  | { type: 'todos:cleared'; deletedCount: number }
  | { type: 'todos:batch-updated'; todos: TodoDto[] }
  | { type: 'todos:batch-deleted'; deletedIds: number[] }
  | {
      type: 'todo:commented';
      todoId: number;
      comment: TodoCommentDto;
      activity: TodoActivityDto;
      commentCount: number;
    }
  | { type: 'todo:comment-deleted'; todoId: number; commentId: number; commentCount: number }
  | { type: 'todo:activity'; todoId: number; activity: TodoActivityDto };

function getActorFromRequest(req: AuthRequest): { name: string; uid: string | null } {
  const uid = req.user?.uid ?? null;
  const rawName = typeof req.user?.name === 'string' ? req.user.name.trim() : '';
  const email = typeof req.user?.email === 'string' ? req.user.email.trim() : '';
  return {
    name: rawName || email || 'Workspace member',
    uid,
  };
}

function parseTodoId(rawId: string | string[] | undefined): number | null {
  if (typeof rawId !== 'string' || !/^\d+$/.test(rawId)) {
    return null;
  }
  const parsed = Number(rawId);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseIdArray(rawIds: unknown, maxCount = 500): { ids: number[]; error?: string } {
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    return { ids: [], error: 'Provide a non-empty array of task IDs.' };
  }
  if (rawIds.length > maxCount) {
    return { ids: [], error: `Too many IDs (maximum ${maxCount}).` };
  }
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const item of rawIds) {
    if (typeof item !== 'number' || !Number.isSafeInteger(item) || item <= 0) {
      return { ids: [], error: 'Task IDs must be valid positive integers.' };
    }
    if (!seen.has(item)) {
      seen.add(item);
      ids.push(item);
    }
  }
  return { ids };
}

function parseOptionalTimestamp(
  raw: unknown,
  fieldLabel: string,
): { provided: boolean; value: Date | null; error?: string } {
  if (raw === undefined) {
    return { provided: false, value: null };
  }
  if (raw === null || raw === '') {
    return { provided: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { provided: true, value: null, error: `${fieldLabel} must be an ISO date string or null.` };
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return { provided: true, value: null, error: `${fieldLabel} must be a valid date.` };
  }
  return { provided: true, value: parsed };
}

function parseOptionalPriority(
  raw: unknown,
): { provided: boolean; value: TodoPriority; error?: string } {
  if (raw === undefined) {
    return { provided: false, value: 'medium' };
  }
  if (typeof raw !== 'string' || !(VALID_PRIORITIES as readonly string[]).includes(raw)) {
    return {
      provided: true,
      value: 'medium',
      error: `Priority must be one of: ${VALID_PRIORITIES.join(', ')}.`,
    };
  }
  return { provided: true, value: raw as TodoPriority };
}

function parseSingleTag(
  raw: unknown,
): { tag: TodoTag | null; error?: string } {
  if (!raw || typeof raw !== 'object') {
    return { tag: null, error: 'Tag must be an object with name and optional color.' };
  }
  const item = raw as { name?: unknown; color?: unknown };
  if (typeof item.name !== 'string' || item.name.trim().length === 0) {
    return { tag: null, error: 'Tag name must be a non-empty string.' };
  }
  const name = item.name.trim();
  if (name.length > 24) {
    return { tag: null, error: 'Tag name must be 24 characters or fewer.' };
  }
  let color: TagColor = 'blue';
  if (item.color !== undefined) {
    if (typeof item.color !== 'string' || !(VALID_TAG_COLORS as readonly string[]).includes(item.color)) {
      return {
        tag: null,
        error: `Tag color must be one of: ${VALID_TAG_COLORS.join(', ')}.`,
      };
    }
    color = item.color as TagColor;
  }
  return { tag: { name, color } };
}

function parseOptionalTags(
  raw: unknown,
): { provided: boolean; value: TodoTag[]; error?: string } {
  if (raw === undefined) {
    return { provided: false, value: [] };
  }
  if (!Array.isArray(raw)) {
    return { provided: true, value: [], error: 'Tags must be an array.' };
  }
  if (raw.length > 8) {
    return { provided: true, value: [], error: 'A task can have at most 8 tags.' };
  }
  const seen = new Set<string>();
  const tags: TodoTag[] = [];
  for (const entry of raw) {
    const parsed = parseSingleTag(entry);
    if (parsed.error || !parsed.tag) {
      return { provided: true, value: [], error: parsed.error || 'Invalid tag entry.' };
    }
    const key = parsed.tag.name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      tags.push(parsed.tag);
    }
  }
  return { provided: true, value: tags };
}

function parseSingleLink(
  raw: unknown,
): { link: TodoLink | null; error?: string } {
  if (!raw || typeof raw !== 'object') {
    return { link: null, error: 'Each link must be an object with url and optional label.' };
  }
  const item = raw as { url?: unknown; label?: unknown };
  if (typeof item.url !== 'string' || item.url.trim().length === 0) {
    return { link: null, error: 'Link URL must be a non-empty string.' };
  }
  const rawUrl = item.url.trim();
  if (rawUrl.length > 2048) {
    return { link: null, error: 'Link URL must be 2048 characters or fewer.' };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return { link: null, error: 'Link URL must be a valid web URL.' };
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return { link: null, error: 'Links must use http:// or https:// URLs.' };
  }
  if (!parsedUrl.hostname) {
    return { link: null, error: 'Link URL must include a valid hostname.' };
  }

  let label = '';
  if (item.label !== undefined) {
    if (typeof item.label !== 'string') {
      return { link: null, error: 'Link label must be text.' };
    }
    label = item.label.trim();
    if (label.length > 60) {
      return { link: null, error: 'Link label must be 60 characters or fewer.' };
    }
  }

  return { link: { url: parsedUrl.toString(), label } };
}

function parseOptionalLinks(
  raw: unknown,
): { provided: boolean; value: TodoLink[]; error?: string } {
  if (raw === undefined) {
    return { provided: false, value: [] };
  }
  if (!Array.isArray(raw)) {
    return { provided: true, value: [], error: 'Links must be an array.' };
  }
  if (raw.length > 8) {
    return { provided: true, value: [], error: 'A task can have at most 8 links.' };
  }
  const seen = new Set<string>();
  const links: TodoLink[] = [];
  for (const entry of raw) {
    const parsed = parseSingleLink(entry);
    if (parsed.error || !parsed.link) {
      return { provided: true, value: [], error: parsed.error || 'Invalid link entry.' };
    }
    if (!seen.has(parsed.link.url)) {
      seen.add(parsed.link.url);
      links.push(parsed.link);
    }
  }
  return { provided: true, value: links };
}

function parseOptionalRecurrence(
  raw: unknown,
): { provided: boolean; value: TodoRecurrence | null; error?: string } {
  if (raw === undefined) {
    return { provided: false, value: null };
  }
  if (raw === null || raw === '') {
    return { provided: true, value: null };
  }
  if (
    typeof raw !== 'string' ||
    !(VALID_RECURRENCES as readonly string[]).includes(raw)
  ) {
    return {
      provided: true,
      value: null,
      error: `Recurrence must be one of: ${VALID_RECURRENCES.join(', ')}, or null.`,
    };
  }
  return { provided: true, value: raw as TodoRecurrence };
}

function parseOptionalSubtasks(
  raw: unknown,
): { provided: boolean; value: TodoSubtask[]; error?: string } {
  if (raw === undefined) {
    return { provided: false, value: [] };
  }
  if (!Array.isArray(raw)) {
    return { provided: true, value: [], error: 'Subtasks must be an array.' };
  }
  if (raw.length > 25) {
    return { provided: true, value: [], error: 'A task can have at most 25 subtasks.' };
  }

  const seen = new Set<string>();
  const subtasks: TodoSubtask[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') {
      return {
        provided: true,
        value: [],
        error: 'Each subtask must be an object with a title.',
      };
    }
    const item = entry as { id?: unknown; title?: unknown; completed?: unknown };
    if (typeof item.title !== 'string' || item.title.trim().length === 0) {
      return {
        provided: true,
        value: [],
        error: 'Each subtask title must be a non-empty string.',
      };
    }
    const title = item.title.trim();
    if (title.length > 160) {
      return {
        provided: true,
        value: [],
        error: 'Subtask title must be 160 characters or fewer.',
      };
    }
    if (item.completed !== undefined && typeof item.completed !== 'boolean') {
      return {
        provided: true,
        value: [],
        error: 'Subtask completed flag must be a boolean.',
      };
    }

    const rawId =
      typeof item.id === 'string' && item.id.trim().length > 0
        ? item.id.trim().slice(0, 64)
        : `sub-${i + 1}`;
    const id = seen.has(rawId) ? `${rawId}-${i + 1}` : rawId;
    seen.add(id);

    subtasks.push({
      id,
      title,
      completed: Boolean(item.completed),
    });
  }

  return { provided: true, value: subtasks };
}

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const broadcast = (event: SyncEvent) => {
    const payload = JSON.stringify(event);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  };

  const broadcastPresence = () => {
    let activeCount = 0;
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        activeCount += 1;
      }
    }
    broadcast({ type: 'presence:update', activeCount });
  };

  wss.on('connection', (socket) => {
    broadcastPresence();

    socket.on('close', () => {
      broadcastPresence();
    });

    socket.on('error', (err) => {
      console.warn('WebSocket client error:', err.message);
    });
  });

  app.use(express.json({ limit: '64kb' }));
  app.use(express.urlencoded({ extended: false }));

  // Attach optional Firebase user if Authorization header is provided
  app.use('/api', optionalAuth);

  // GET /api/todos
  app.get('/api/todos', async (req: Request, res: Response) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const priority = typeof req.query.priority === 'string' ? req.query.priority : undefined;
      const tag = typeof req.query.tag === 'string' ? req.query.tag : undefined;
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const rows = await listTodos({ status, priority, tag, q });
      res.json({ todos: rows });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to load todos.';
      res.status(500).json({ error: message });
    }
  });

  // POST /api/todos/reorder
  app.post('/api/todos/reorder', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const parsedIds = parseIdArray(body?.orderedIds, 2000);
    if (parsedIds.error) {
      res.status(400).json({ error: parsedIds.error });
      return;
    }

    try {
      const finalOrder = await reorderTodos(parsedIds.ids);
      broadcast({ type: 'todos:reordered', orderedIds: finalOrder });
      res.json({ orderedIds: finalOrder });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to reorder todos.';
      res.status(500).json({ error: message });
    }
  });

  // POST /api/todos/batch
  app.post('/api/todos/batch', async (req: AuthRequest, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const parsedIds = parseIdArray(body?.ids, 500);
    if (parsedIds.error) {
      res.status(400).json({ error: parsedIds.error });
      return;
    }

    const action = body?.action;
    if (typeof action !== 'string') {
      res.status(400).json({ error: 'Batch action is required.' });
      return;
    }

    const actor = getActorFromRequest(req);

    try {
      if (action === 'delete') {
        const deletedIds = await batchDeleteTodos(parsedIds.ids);
        if (deletedIds.length > 0) {
          broadcast({ type: 'todos:batch-deleted', deletedIds });
        }
        res.json({ deletedIds });
        return;
      }

      if (action === 'complete' || action === 'reopen') {
        const result = await batchUpdateTodos(parsedIds.ids, { action }, actor);
        if (result.todos.length > 0) {
          broadcast({ type: 'todos:batch-updated', todos: result.todos });
        }
        for (const spawned of result.createdTodos) {
          broadcast({ type: 'todo:created', todo: spawned });
        }
        res.json({ todos: result.todos, createdTodos: result.createdTodos });
        return;
      }

      if (action === 'priority') {
        const priorityParsed = parseOptionalPriority(body?.priority);
        if (!priorityParsed.provided || priorityParsed.error) {
          res.status(400).json({ error: priorityParsed.error || 'Priority is required.' });
          return;
        }
        const result = await batchUpdateTodos(
          parsedIds.ids,
          {
            action: 'priority',
            priority: priorityParsed.value,
          },
          actor,
        );
        if (result.todos.length > 0) {
          broadcast({ type: 'todos:batch-updated', todos: result.todos });
        }
        res.json({ todos: result.todos });
        return;
      }

      if (action === 'add-tag') {
        const tagParsed = parseSingleTag(body?.tag);
        if (tagParsed.error || !tagParsed.tag) {
          res.status(400).json({ error: tagParsed.error || 'Tag is required.' });
          return;
        }
        const result = await batchUpdateTodos(
          parsedIds.ids,
          {
            action: 'add-tag',
            tag: tagParsed.tag,
          },
          actor,
        );
        if (result.todos.length > 0) {
          broadcast({ type: 'todos:batch-updated', todos: result.todos });
        }
        res.json({ todos: result.todos });
        return;
      }

      if (action === 'remove-tag') {
        if (typeof body?.tagName !== 'string' || body.tagName.trim().length === 0) {
          res.status(400).json({ error: 'tagName is required.' });
          return;
        }
        const result = await batchUpdateTodos(
          parsedIds.ids,
          {
            action: 'remove-tag',
            tagName: body.tagName.trim().slice(0, 24),
          },
          actor,
        );
        if (result.todos.length > 0) {
          broadcast({ type: 'todos:batch-updated', todos: result.todos });
        }
        res.json({ todos: result.todos });
        return;
      }

      res.status(400).json({ error: 'Unsupported batch action.' });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Batch operation failed.';
      res.status(500).json({ error: message });
    }
  });

  // POST /api/todos/clear-completed
  app.post('/api/todos/clear-completed', async (_req: Request, res: Response) => {
    try {
      const deletedCount = await clearCompletedTodos();
      if (deletedCount > 0) {
        broadcast({ type: 'todos:cleared', deletedCount });
      }
      res.json({ deletedCount });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to clear completed todos.';
      res.status(500).json({ error: message });
    }
  });

  // GET /api/todos/:id
  app.get('/api/todos/:id', async (req: Request, res: Response) => {
    const id = parseTodoId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid todo ID.' });
      return;
    }

    try {
      const todo = await getTodoById(id);
      if (!todo) {
        res.status(404).json({ error: 'Todo not found.' });
        return;
      }
      res.json({ todo });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to fetch todo.';
      res.status(500).json({ error: message });
    }
  });

  // POST /api/todos
  app.post('/api/todos', async (req: AuthRequest, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const rawTitle = body?.title;
    const rawDescription = body?.description;
    const rawCompleted = body?.completed;

    if (typeof rawTitle !== 'string' || rawTitle.trim().length === 0) {
      res.status(400).json({ error: 'Title is required.' });
      return;
    }

    const title = rawTitle.trim();
    if (title.length > 200) {
      res.status(400).json({ error: 'Title must be 200 characters or fewer.' });
      return;
    }

    if (rawDescription !== undefined && typeof rawDescription !== 'string') {
      res.status(400).json({ error: 'Description must be text.' });
      return;
    }

    const description = typeof rawDescription === 'string' ? rawDescription.trim() : '';
    if (description.length > 5000) {
      res.status(400).json({ error: 'Description must be 5000 characters or fewer.' });
      return;
    }

    if (rawCompleted !== undefined && typeof rawCompleted !== 'boolean') {
      res.status(400).json({ error: 'Completed must be a boolean.' });
      return;
    }

    const priorityParsed = parseOptionalPriority(body?.priority);
    if (priorityParsed.error) {
      res.status(400).json({ error: priorityParsed.error });
      return;
    }

    const tagsParsed = parseOptionalTags(body?.tags);
    if (tagsParsed.error) {
      res.status(400).json({ error: tagsParsed.error });
      return;
    }

    const linksParsed = parseOptionalLinks(body?.links);
    if (linksParsed.error) {
      res.status(400).json({ error: linksParsed.error });
      return;
    }

    const recurrenceParsed = parseOptionalRecurrence(body?.recurrence);
    if (recurrenceParsed.error) {
      res.status(400).json({ error: recurrenceParsed.error });
      return;
    }

    const subtasksParsed = parseOptionalSubtasks(body?.subtasks);
    if (subtasksParsed.error) {
      res.status(400).json({ error: subtasksParsed.error });
      return;
    }

    const estimatedMinutes =
      typeof body?.estimatedMinutes === 'number' &&
      Number.isSafeInteger(body.estimatedMinutes) &&
      body.estimatedMinutes >= 0
        ? body.estimatedMinutes
        : 0;
    const actualMinutes =
      typeof body?.actualMinutes === 'number' &&
      Number.isSafeInteger(body.actualMinutes) &&
      body.actualMinutes >= 0
        ? body.actualMinutes
        : 0;

    const dueParsed = parseOptionalTimestamp(body?.dueAt, 'Due date');
    if (dueParsed.error) {
      res.status(400).json({ error: dueParsed.error });
      return;
    }

    const reminderParsed = parseOptionalTimestamp(body?.reminderAt, 'Reminder');
    if (reminderParsed.error) {
      res.status(400).json({ error: reminderParsed.error });
      return;
    }

    let blockedByIds: number[] = [];
    if (body?.blockedByIds !== undefined) {
      const parsedBlocked = parseIdArray(body.blockedByIds, 20);
      if (parsedBlocked.error) {
        res.status(400).json({ error: parsedBlocked.error });
        return;
      }
      blockedByIds = parsedBlocked.ids;
    }

    try {
      if (req.user) {
        await upsertUser(
          req.user.uid,
          req.user.email ?? '',
          typeof req.user.name === 'string' ? req.user.name : null,
        );
      }

      const actor = getActorFromRequest(req);
      const todo = await createTodo({
        title,
        description,
        completed: typeof rawCompleted === 'boolean' ? rawCompleted : false,
        priority: priorityParsed.value,
        recurrence: recurrenceParsed.provided ? recurrenceParsed.value : null,
        tags: tagsParsed.value,
        links: linksParsed.value,
        subtasks: subtasksParsed.value,
        estimatedMinutes,
        actualMinutes,
        blockedByIds,
        dueAt: dueParsed.provided ? dueParsed.value : null,
        reminderAt: reminderParsed.provided ? reminderParsed.value : null,
        authorUid: actor.uid,
        actorName: actor.name,
      });

      broadcast({ type: 'todo:created', todo });
      res.status(201).json({ todo });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to create todo.';
      res.status(500).json({ error: message });
    }
  });

  // PATCH / PUT /api/todos/:id
  const handleUpdate = async (req: AuthRequest, res: Response) => {
    const id = parseTodoId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid todo ID.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Request body is required.' });
      return;
    }

    const patch: {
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
      blockedByIds?: number[];
      dueAt?: Date | null;
      reminderAt?: Date | null;
    } = {};

    if (body.title !== undefined) {
      if (typeof body.title !== 'string' || body.title.trim().length === 0) {
        res.status(400).json({ error: 'Title must be a non-empty string.' });
        return;
      }
      if (body.title.trim().length > 200) {
        res.status(400).json({ error: 'Title must be 200 characters or fewer.' });
        return;
      }
      patch.title = body.title.trim();
    }

    if (body.description !== undefined) {
      if (typeof body.description !== 'string') {
        res.status(400).json({ error: 'Description must be text.' });
        return;
      }
      if (body.description.trim().length > 5000) {
        res.status(400).json({ error: 'Description must be 5000 characters or fewer.' });
        return;
      }
      patch.description = body.description.trim();
    }

    if (body.completed !== undefined) {
      if (typeof body.completed !== 'boolean') {
        res.status(400).json({ error: 'Completed must be a boolean.' });
        return;
      }
      patch.completed = body.completed;
    }

    const priorityParsed = parseOptionalPriority(body.priority);
    if (priorityParsed.error) {
      res.status(400).json({ error: priorityParsed.error });
      return;
    }
    if (priorityParsed.provided) {
      patch.priority = priorityParsed.value;
    }

    const recurrenceParsed = parseOptionalRecurrence(body.recurrence);
    if (recurrenceParsed.error) {
      res.status(400).json({ error: recurrenceParsed.error });
      return;
    }
    if (recurrenceParsed.provided) {
      patch.recurrence = recurrenceParsed.value;
    }

    const tagsParsed = parseOptionalTags(body.tags);
    if (tagsParsed.error) {
      res.status(400).json({ error: tagsParsed.error });
      return;
    }
    if (tagsParsed.provided) {
      patch.tags = tagsParsed.value;
    }

    const linksParsed = parseOptionalLinks(body.links);
    if (linksParsed.error) {
      res.status(400).json({ error: linksParsed.error });
      return;
    }
    if (linksParsed.provided) {
      patch.links = linksParsed.value;
    }

    const subtasksParsed = parseOptionalSubtasks(body.subtasks);
    if (subtasksParsed.error) {
      res.status(400).json({ error: subtasksParsed.error });
      return;
    }
    if (subtasksParsed.provided) {
      patch.subtasks = subtasksParsed.value;
    }

    if (body.estimatedMinutes !== undefined) {
      if (
        typeof body.estimatedMinutes !== 'number' ||
        !Number.isSafeInteger(body.estimatedMinutes) ||
        body.estimatedMinutes < 0
      ) {
        res.status(400).json({ error: 'estimatedMinutes must be a non-negative integer.' });
        return;
      }
      patch.estimatedMinutes = body.estimatedMinutes;
    }

    if (body.actualMinutes !== undefined) {
      if (
        typeof body.actualMinutes !== 'number' ||
        !Number.isSafeInteger(body.actualMinutes) ||
        body.actualMinutes < 0
      ) {
        res.status(400).json({ error: 'actualMinutes must be a non-negative integer.' });
        return;
      }
      patch.actualMinutes = body.actualMinutes;
    }

    if (body.blockedByIds !== undefined) {
      const parsedBlocked = parseIdArray(body.blockedByIds, 20);
      if (parsedBlocked.error) {
        res.status(400).json({ error: parsedBlocked.error });
        return;
      }
      patch.blockedByIds = parsedBlocked.ids;
    }

    const dueParsed = parseOptionalTimestamp(body.dueAt, 'Due date');
    if (dueParsed.error) {
      res.status(400).json({ error: dueParsed.error });
      return;
    }
    if (dueParsed.provided) {
      patch.dueAt = dueParsed.value;
    }

    const reminderParsed = parseOptionalTimestamp(body.reminderAt, 'Reminder');
    if (reminderParsed.error) {
      res.status(400).json({ error: reminderParsed.error });
      return;
    }
    if (reminderParsed.provided) {
      patch.reminderAt = reminderParsed.value;
    }

    if (Object.keys(patch).length === 0) {
      res.status(400).json({ error: 'Provide at least one field to update.' });
      return;
    }

    try {
      const actor = getActorFromRequest(req);
      const result = await updateTodo(id, patch, actor);
      if (!result) {
        res.status(404).json({ error: 'Todo not found.' });
        return;
      }
      broadcast({ type: 'todo:updated', todo: result.todo });
      if (result.nextOccurrence) {
        broadcast({ type: 'todo:created', todo: result.nextOccurrence });
      }
      if (result.activity) {
        broadcast({ type: 'todo:activity', todoId: id, activity: result.activity });
      }
      res.json({
        todo: result.todo,
        ...(result.nextOccurrence ? { nextOccurrence: result.nextOccurrence } : {}),
        ...(result.activity ? { activity: result.activity } : {}),
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to update todo.';
      res.status(500).json({ error: message });
    }
  };

  app.patch('/api/todos/:id', handleUpdate);
  app.put('/api/todos/:id', handleUpdate);

  // GET /api/todos/:id/timeline
  app.get('/api/todos/:id/timeline', async (req: Request, res: Response) => {
    const id = parseTodoId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid todo ID.' });
      return;
    }

    try {
      const timeline = await getTodoTimeline(id);
      if (!timeline) {
        res.status(404).json({ error: 'Todo not found.' });
        return;
      }
      res.json(timeline);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to fetch timeline.';
      res.status(500).json({ error: message });
    }
  });

  // POST /api/todos/:id/comments
  app.post('/api/todos/:id/comments', async (req: AuthRequest, res: Response) => {
    const id = parseTodoId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid todo ID.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (typeof body?.body !== 'string' || body.body.trim().length === 0) {
      res.status(400).json({ error: 'Comment text is required.' });
      return;
    }
    const commentBody = body.body.trim();
    if (commentBody.length > 2000) {
      res.status(400).json({ error: 'Comment must be 2000 characters or fewer.' });
      return;
    }

    if (body.authorName !== undefined && typeof body.authorName !== 'string') {
      res.status(400).json({ error: 'Author name must be text.' });
      return;
    }
    const actor = getActorFromRequest(req);
    const providedName =
      typeof body.authorName === 'string' ? body.authorName.trim() : '';
    if (providedName.length > 60) {
      res.status(400).json({ error: 'Author name must be 60 characters or fewer.' });
      return;
    }
    const authorName = providedName || actor.name;

    try {
      const result = await addTodoComment(id, {
        body: commentBody,
        authorName,
        authorUid: actor.uid,
      });
      if (!result) {
        res.status(404).json({ error: 'Todo not found.' });
        return;
      }
      broadcast({
        type: 'todo:commented',
        todoId: id,
        comment: result.comment,
        activity: result.activity,
        commentCount: result.commentCount,
      });
      res.status(201).json(result);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to post comment.';
      res.status(500).json({ error: message });
    }
  });

  // DELETE /api/todos/:id/comments/:commentId
  app.delete(
    '/api/todos/:id/comments/:commentId',
    async (req: Request, res: Response) => {
      const id = parseTodoId(req.params.id);
      const commentId = parseTodoId(req.params.commentId);
      if (!id || !commentId) {
        res.status(400).json({ error: 'Invalid task or comment ID.' });
        return;
      }

      try {
        const result = await deleteTodoComment(id, commentId);
        if (!result) {
          res.status(404).json({ error: 'Todo not found.' });
          return;
        }
        if (!result.deleted) {
          res.status(404).json({ error: 'Comment not found.' });
          return;
        }
        broadcast({
          type: 'todo:comment-deleted',
          todoId: id,
          commentId,
          commentCount: result.commentCount,
        });
        res.json({ deleted: true, commentId, commentCount: result.commentCount });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : 'Failed to delete comment.';
        res.status(500).json({ error: message });
      }
    },
  );

  // POST /api/todos/:id/activity
  app.post('/api/todos/:id/activity', async (req: AuthRequest, res: Response) => {
    const id = parseTodoId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid todo ID.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (body?.action !== 'focus_logged') {
      res.status(400).json({ error: 'Unsupported manual activity action.' });
      return;
    }

    if (typeof body.summary !== 'string' || body.summary.trim().length === 0) {
      res.status(400).json({ error: 'Activity summary is required.' });
      return;
    }
    const summary = body.summary.trim();
    if (summary.length > 200) {
      res.status(400).json({ error: 'Activity summary must be 200 characters or fewer.' });
      return;
    }

    if (body.actorName !== undefined && typeof body.actorName !== 'string') {
      res.status(400).json({ error: 'Actor name must be text.' });
      return;
    }
    const actor = getActorFromRequest(req);
    const providedName =
      typeof body.actorName === 'string' ? body.actorName.trim() : '';
    if (providedName.length > 60) {
      res.status(400).json({ error: 'Actor name must be 60 characters or fewer.' });
      return;
    }

    try {
      const activity = await logTodoActivity(id, {
        action: 'focus_logged',
        summary,
        actorName: providedName || actor.name,
        actorUid: actor.uid,
      });
      if (!activity) {
        res.status(404).json({ error: 'Todo not found.' });
        return;
      }
      broadcast({ type: 'todo:activity', todoId: id, activity });
      res.status(201).json({ activity });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Failed to log task activity.';
      res.status(500).json({ error: message });
    }
  });

  // POST /api/ai/breakdown
  app.post('/api/ai/breakdown', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const description = typeof body?.description === 'string' ? body.description.trim() : '';

    if (!title) {
      res.status(400).json({ error: 'Task title is required for AI breakdown.' });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: `Analyze this task and break it down into actionable subtasks (3 to 6 steps), suggest a recommended priority (urgent, high, medium, low), and estimate total completion time in minutes.
Title: ${title}
Description: ${description}`,
        system_instruction:
          'You are an expert productivity assistant. Return JSON with keys: subtasks (array of strings), priority (urgent|high|medium|low), estimatedMinutes (integer number of minutes).',
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              subtasks: {
                type: 'array',
                items: { type: 'string' },
                description: 'Actionable subtask steps',
              },
              priority: {
                type: 'string',
                enum: ['urgent', 'high', 'medium', 'low'],
                description: 'Recommended priority',
              },
              estimatedMinutes: {
                type: 'integer',
                description: 'Estimated minutes to complete',
              },
            },
            required: ['subtasks', 'priority', 'estimatedMinutes'],
          },
        },
        store: false,
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
      res.json(parsed);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'AI breakdown failed.';
      res.status(500).json({ error: message });
    }
  });

  // POST /api/ai/schedule
  app.post('/api/ai/schedule', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const description = typeof body?.description === 'string' ? body.description.trim() : '';
    const priority = typeof body?.priority === 'string' ? body.priority : 'medium';
    const estimatedMinutes = typeof body?.estimatedMinutes === 'number' ? body.estimatedMinutes : 30;

    if (!title) {
      res.status(400).json({ error: 'Task title is required for smart scheduling.' });
      return;
    }

    try {
      const allTodos = await listTodos();
      const activeTodos = allTodos.filter(t => !t.completed).map(t => ({
        title: t.title,
        priority: t.priority,
        dueAt: t.dueAt,
        estimatedMinutes: t.estimatedMinutes,
      }));

      const nowIso = new Date().toISOString();

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: `Current Date/Time: ${nowIso}
Task to Schedule:
- Title: ${title}
- Description: ${description}
- Priority: ${priority}
- Estimated Minutes: ${estimatedMinutes}

Current Active Workload (existing tasks):
${JSON.stringify(activeTodos.slice(0, 15), null, 2)}

Recommend an optimal due date/time (dueAt) and reminder date/time (reminderAt) in ISO 8601 format (e.g. 2026-12-25T17:00:00.000Z), considering task priority (urgent = sooner, low = later), estimated effort, and current workload congestion. Also provide brief reasoning.`,
        system_instruction:
          'You are an expert AI productivity scheduler. Return JSON with keys: dueAt (ISO string or null), reminderAt (ISO string or null), reasoning (string explanation). All datetime strings must be valid ISO 8601 strings in the future relative to current time.',
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              dueAt: {
                type: 'string',
                description: 'Recommended due datetime in ISO 8601 format',
              },
              reminderAt: {
                type: 'string',
                description: 'Recommended reminder datetime in ISO 8601 format',
              },
              reasoning: {
                type: 'string',
                description: 'Explanation for why this schedule was recommended',
              },
            },
            required: ['dueAt', 'reminderAt', 'reasoning'],
          },
        },
        store: false,
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
      res.json(parsed);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'AI smart scheduling failed.';
      res.status(500).json({ error: message });
    }
  });

  // GET /api/webhooks
  app.get('/api/webhooks', async (_req: Request, res: Response) => {
    try {
      const subs = await listWebhookSubscriptions();
      res.json({ subscriptions: subs });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to list webhooks.';
      res.status(500).json({ error: message });
    }
  });

  // POST /api/webhooks
  app.post('/api/webhooks', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const url = typeof body?.url === 'string' ? body.url.trim() : '';
    const secret = typeof body?.secret === 'string' ? body.secret.trim() : '';
    const eventType = typeof body?.eventType === 'string' ? body.eventType.trim() : 'all';

    if (!url) {
      res.status(400).json({ error: 'Webhook URL is required.' });
      return;
    }
    try {
      new URL(url);
    } catch {
      res.status(400).json({ error: 'Invalid webhook URL.' });
      return;
    }

    try {
      const sub = await createWebhookSubscription({ url, secret, eventType });
      res.status(201).json({ subscription: sub });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to create webhook.';
      res.status(500).json({ error: message });
    }
  });

  // DELETE /api/webhooks/:id
  app.delete('/api/webhooks/:id', async (req: Request, res: Response) => {
    const id = parseTodoId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid webhook ID.' });
      return;
    }

    try {
      const deleted = await deleteWebhookSubscription(id);
      if (!deleted) {
        res.status(404).json({ error: 'Webhook subscription not found.' });
        return;
      }
      res.json({ deleted: true, id });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to delete webhook.';
      res.status(500).json({ error: message });
    }
  });

  // DELETE /api/todos/:id
  app.delete('/api/todos/:id', async (req: Request, res: Response) => {
    const id = parseTodoId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid todo ID.' });
      return;
    }

    try {
      const deleted = await deleteTodo(id);
      if (!deleted) {
        res.status(404).json({ error: 'Todo not found.' });
        return;
      }
      broadcast({ type: 'todo:deleted', id });
      res.json({ deleted: true, id });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to delete todo.';
      res.status(500).json({ error: message });
    }
  });

  // Unknown API routes return JSON 404
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled server error:', err);
    if (req.path.startsWith('/api')) {
      res.status(500).json({ error: 'Internal server error.' });
      return;
    }
    res.status(500).send('Internal server error.' );
  });

  server.listen(PORT, HOST, () => {
    console.log(`Todos server listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
