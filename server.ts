import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { getTodoById, listTodos, serializeTodo } from './src/store.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));

// Browser scope: GET /
app.get('/', (_req: Request, res: Response) => {
  res.render('index', {
    flash: {
      info: '',
      error: '',
    },
  });
});

// API scope: /api/todos (index & show)
app.get('/api/todos', (_req: Request, res: Response) => {
  const todos = listTodos();
  res.json({
    todos: todos.map(serializeTodo),
  });
});

app.get('/api/todos/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(404).json({ error: 'Todo not found' });
    return;
  }

  const todo = getTodoById(id);
  if (!todo) {
    res.status(404).json({ error: 'Todo not found' });
    return;
  }

  res.json({
    todo: serializeTodo(todo),
  });
});

// 404 handler (matches Todos.ErrorView)
app.use((req: Request, res: Response) => {
  if (req.path.startsWith('/api')) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.status(404).send('Page not found');
});

// 500 error handler (matches Todos.ErrorView)
app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  if (req.path.startsWith('/api')) {
    res.status(500).json({ error: 'Internal server error' });
    return;
  }
  res.status(500).send('Internal server error');
});

app.listen(PORT, HOST, () => {
  console.log(`Todos server listening on http://${HOST}:${PORT}`);
});
