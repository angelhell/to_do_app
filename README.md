# Todos

Interactive shared todo workspace and REST API built with React, Vite, Express, Drizzle ORM, and Cloud SQL PostgreSQL.

## Features

- Create, edit, delete, and mark tasks complete
- Search and filter tasks by status (`All`, `Active`, `Completed`)
- Persistent PostgreSQL storage via Drizzle ORM
- Full REST API with interactive live request runner

## REST Endpoints

- `GET /api/todos` — List tasks (supports `?status=active|completed` and `?q=search`)
- `GET /api/todos/:id` — Retrieve a single task by ID
- `POST /api/todos` — Create a new task (`{ title, description, completed }`)
- `PATCH /api/todos/:id` — Update a task (`{ title, description, completed }`)
- `DELETE /api/todos/:id` — Delete a task
- `POST /api/todos/clear-completed` — Remove all completed tasks