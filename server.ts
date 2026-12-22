import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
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
  | { type: 'todos:cleared'; deletedCount: number };

function parseTodoId(rawId: string | string[] | undefined): number | null {
  if (typeof rawId !== 'string' || !/^\d+$/.test(rawId)) {
    return null;
  }
  const parsed = Number(rawId);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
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
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const rows = await listTodos({ status, q });
      res.json({ todos: rows });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to load todos.';
      res.status(500).json({ error: message });
    }
  });

  // POST /api/todos/reorder
  app.post('/api/todos/reorder', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const rawOrderedIds = body?.orderedIds;

    if (!Array.isArray(rawOrderedIds) || rawOrderedIds.length === 0) {
      res.status(400).json({ error: 'orderedIds must be a non-empty array of task IDs.' });
      return;
    }

    if (rawOrderedIds.length > 2000) {
      res.status(400).json({ error: 'Too many IDs in reorder payload.' });
      return;
    }

    const orderedIds: number[] = [];
    const seen = new Set<number>();
    for (const item of rawOrderedIds) {
      if (typeof item !== 'number' || !Number.isSafeInteger(item) || item <= 0) {
        res.status(400).json({ error: 'orderedIds must contain valid positive integer IDs.' });
        return;
      }
      if (!seen.has(item)) {
        seen.add(item);
        orderedIds.push(item);
      }
    }

    try {
      const finalOrder = await reorderTodos(orderedIds);
      broadcast({ type: 'todos:reordered', orderedIds: finalOrder });
      res.json({ orderedIds: finalOrder });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to reorder todos.';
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

    const patch: { title?: string; description?: string; completed?: boolean } = {};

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
