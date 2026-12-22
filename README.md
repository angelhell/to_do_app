# Todos

Node.js / Express + EJS application migrated from the original Elixir/Phoenix `todos` repository.

## Running

```bash
npm install
npm run dev
```

The server listens on `http://0.0.0.0:3000`.

## Endpoints

- `GET /` — Renders the application home page (`views/index.ejs`)
- `GET /api/todos` — Lists all todos (`{ todos: [{ title, description }] }`)
- `GET /api/todos/:id` — Retrieves a single todo by ID (`{ todo: { title, description } }`)