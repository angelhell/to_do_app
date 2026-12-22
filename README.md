# Todos

Interactive shared todo workspace and REST API built with React, Vite, Express, WebSockets, Drizzle ORM, and Cloud SQL PostgreSQL.

## Features

- Real-time multi-device sync and active session count over WebSockets (`/ws`)
- Manual drag-and-drop and keyboard (`Alt+ArrowUp` / `Alt+ArrowDown`) task ordering persisted in PostgreSQL
- Compact keyboard-first task list (`J`/`K` navigate, `X` toggle, `E` edit, `N` new task, `/` search, `Cmd/Ctrl+K` quick command palette)
- Dark and light mode theme toggle
- Full REST API with interactive live request runner

## REST Endpoints

- `GET /api/todos` — List tasks ordered by manual position (supports `?status=active|completed` and `?q=search`)
- `GET /api/todos/:id` — Retrieve a single task by ID
- `POST /api/todos` — Create a new task (`{ title, description, completed }`)
- `PATCH /api/todos/:id` — Update a task (`{ title, description, completed }`)
- `POST /api/todos/reorder` — Persist manual ordering (`{ orderedIds }`)
- `DELETE /api/todos/:id` — Delete a task
- `POST /api/todos/clear-completed` — Remove all completed tasks