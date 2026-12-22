import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  VALID_PRIORITIES,
  VALID_TAG_COLORS,
  batchDeleteTodos,
  batchUpdateTodos,
  clearCompletedTodos,
  createTodo,
  deleteTodo,
  getTodoById,
  listTodos,
  reorderTodos,
  updateTodo,
  upsertUser,
  type TodoDto,
} from './src/db/todos.ts';
import type { TagColor, TodoLink, TodoPriority, TodoTag } from './src/db/schema.ts';
import { optionalAuth, type AuthRequest } from './src/middleware/auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env['PORT']) || 3000;
const HOST = '0.0.0.0';
const IS_PROD = process.env['NODE_ENV'] === 'production';

type SyncEvent =
  | { type: 'presence:update'; activeCount: number }
  | { type: 'todo:created'; todo: TodoDto }
  | { type: 'todo:updated'; todo: TodoDto }
  | { type: 'todo:deleted'; id: number }
  | { type: 'todos:reordered'; orderedIds: number[] }
  | { type: 'todos:cleared'; deletedCount: number }
  | { type: 'todos:batch-updated'; todos: TodoDto[] }
  | { type: 'todos:batch-deleted'; deletedIds: number[] };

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
  app.post('/api/todos/batch', async (req: Request, res: Response) => {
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
        const updated = await batchUpdateTodos(parsedIds.ids, { action });
        if (updated.length > 0) {
          broadcast({ type: 'todos:batch-updated', todos: updated });
        }
        res.json({ todos: updated });
        return;
      }

      if (action === 'priority') {
        const priorityParsed = parseOptionalPriority(body?.priority);
        if (!priorityParsed.provided || priorityParsed.error) {
          res.status(400).json({ error: priorityParsed.error || 'Priority is required.' });
          return;
        }
        const updated = await batchUpdateTodos(parsedIds.ids, {
          action: 'priority',
          priority: priorityParsed.value,
        });
        if (updated.length > 0) {
          broadcast({ type: 'todos:batch-updated', todos: updated });
        }
        res.json({ todos: updated });
        return;
      }

      if (action === 'add-tag') {
        const tagParsed = parseSingleTag(body?.tag);
        if (tagParsed.error || !tagParsed.tag) {
          res.status(400).json({ error: tagParsed.error || 'Tag is required.' });
          return;
        }
        const updated = await batchUpdateTodos(parsedIds.ids, {
          action: 'add-tag',
          tag: tagParsed.tag,
        });
        if (updated.length > 0) {
          broadcast({ type: 'todos:batch-updated', todos: updated });
        }
        res.json({ todos: updated });
        return;
      }

      if (action === 'remove-tag') {
        if (typeof body?.tagName !== 'string' || body.tagName.trim().length === 0) {
          res.status(400).json({ error: 'tagName is required.' });
          return;
        }
        const updated = await batchUpdateTodos(parsedIds.ids, {
          action: 'remove-tag',
          tagName: body.tagName.trim().slice(0, 24),
        });
        if (updated.length > 0) {
          broadcast({ type: 'todos:batch-updated', todos: updated });
        }
        res.json({ todos: updated });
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

    try {
      if (req.user) {
        await upsertUser(
          req.user.uid,
          req.user.email ?? '',
          typeof req.user.name === 'string' ? req.user.name : null,
        );
      }

      const todo = await createTodo({
        title,
        description,
        completed: typeof rawCompleted === 'boolean' ? rawCompleted : false,
        priority: priorityParsed.value,
        tags: tagsParsed.value,
        links: linksParsed.value,
        dueAt: dueParsed.provided ? dueParsed.value : null,
        reminderAt: reminderParsed.provided ? reminderParsed.value : null,
        authorUid: req.user?.uid ?? null,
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
      tags?: TodoTag[];
      links?: TodoLink[];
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
      const updated = await updateTodo(id, patch);
      if (!updated) {
        res.status(404).json({ error: 'Todo not found.' });
        return;
      }
      broadcast({ type: 'todo:updated', todo: updated });
      res.json({ todo: updated });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to update todo.';
      res.status(500).json({ error: message });
    }
  };

  app.patch('/api/todos/:id', handleUpdate);
  app.put('/api/todos/:id', handleUpdate);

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
    res.status(500).send('Internal server error.');
  });

  server.listen(PORT, HOST, () => {
    console.log(`Todos server listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
