<div align="center">

# Todos — Real-Time Collaborative Task Workspace & REST API

**A fast, keyboard-first task management workspace engineered with real-time WebSocket synchronization, transactional Cloud SQL PostgreSQL persistence, defense-in-depth validation, and a built-in live REST API runner.**

<!-- Language & Stack Icons -->
<p>
  <img src="https://img.shields.io/badge/TypeScript-7.x-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=0f172a" alt="React 19" />
  <img src="https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite 8" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white" alt="Tailwind CSS 4" />
  <img src="https://img.shields.io/badge/Node.js-Express_5-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js and Express 5" />
  <img src="https://img.shields.io/badge/PostgreSQL-Cloud_SQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white" alt="PostgreSQL Cloud SQL" />
  <img src="https://img.shields.io/badge/Drizzle_ORM-0.45-C5F74F?style=for-the-badge&logo=drizzle&logoColor=0f172a" alt="Drizzle ORM" />
  <img src="https://img.shields.io/badge/WebSockets-ws-010101?style=for-the-badge&logo=socketdotio&logoColor=white" alt="WebSockets" />
  <img src="https://img.shields.io/badge/Firebase-Auth-FFCA28?style=for-the-badge&logo=firebase&logoColor=0f172a" alt="Firebase Auth" />
</p>

<p>
  <a href="https://skillicons.dev">
    <img src="https://skillicons.dev/icons?i=ts,react,vite,tailwind,nodejs,express,postgres,firebase" alt="Tech stack icons: TypeScript, React, Vite, Tailwind CSS, Node.js, Express, PostgreSQL, Firebase" />
  </a>
</p>

</div>

---

## Why This App Stands Out

Most todo apps stop at basic `CRUD`. **Todos** is built like a modern engineering productivity tool:

- **Zero-Friction Collaboration, Real Durability**: Instant shared workspace out of the box (optional Google sign-in via Firebase Auth for task attribution), backed by **Cloud SQL PostgreSQL** and synchronized across tabs and devices over **WebSockets (`/ws`)** with live online presence counts.
- **Built for Speed & Power Users**: Navigate, toggle, edit, multi-select (`Shift+Click` or `S`), reorder (`Alt+Arrow` or drag-and-drop), filter (`1`–`5`), or launch any action via the **`Cmd/Ctrl + K` Command Palette** without lifting your hands from the keyboard.
- **Structured Task Organization**: Assign **4 priority levels** (`urgent`, `high`, `medium`, `low`), **color-coded tags** (6 curated palettes with dark-mode contrast tuning), **due dates & browser/in-app reminders**, **reference URLs with smart preview badges**, plus **Group & Sort controls** above the list.
- **Bulk Triage & Dopamine Polish**: Select multiple tasks to batch-complete, reopen, reprioritize, tag, untag, or delete in one atomic transaction—and trigger a **zero-dependency HiDPI `<canvas>` confetti burst** whenever all tasks in the active view are completed.
- **Developer-Ready Built-In API Workbench**: Switch to the **REST API** tab anytime to inspect endpoints and execute live HTTP requests against PostgreSQL right inside the UI.

---

## App Screenshots

### 1. Light Mode Workspace — Priorities, Tags, Deadlines & Link Preview Badges
![Light mode workspace showing Views sidebar, tag directory, quick-add composer with priority selector, group and sort controls, deadline chips, and domain link preview badges](./src/assets/images/workspace_light_ui_1797966360814.jpg)

### 2. Dark Mode Workspace — Multi-Select Batch Toolbar, Reminders & Confetti Celebration
![Dark mode workspace showing active reminder banner, multi-select batch action bar, priority-grouped tasks, clickable link preview pills, and HiDPI canvas confetti celebration](./src/assets/images/workspace_dark_batch_1797966361137.jpg)

### 3. Built-In REST API Reference & Live Request Runner
![Split-pane REST API reference tab showing endpoint catalog on the left and live interactive JSON request builder and response viewer on the right](./src/assets/images/api_runner_ui_1797966362331.jpg)

---

## Technology Stack

| Layer | Technology | Version / Spec | Role in This Project |
| :--- | :--- | :--- | :--- |
| **Language** | TypeScript | `^7.1.2` | Strict end-to-end type safety across Drizzle schema, Express routes, WebSocket events, and React UI |
| **Frontend** | React + Vite | React `19.3` / Vite `8.4` | Fast SPA rendering with Vite middleware integration in dev (`hmr: false`) and static bundle serving in prod |
| **Styling** | Tailwind CSS | `^4.3.5` (`@tailwindcss/vite`) | Zero-runtime CSS utility compilation, custom typography (`Plus Jakarta Sans`, `DM Sans`, `JetBrains Mono`), and class-based dark mode |
| **Icons** | Lucide React | `^1.95.0` | Crisp consistent vector iconography for actions, link types (`code`, `design`, `doc`, `web`), and status indicators |
| **Backend & Realtime** | Express + `ws` | Express `5.3` / `ws` `8.23` | Shared single-port HTTP + WebSocket server (`0.0.0.0:3000`) serving REST endpoints and pushing live sync events |
| **Database & ORM** | PostgreSQL + Drizzle ORM | `pg` `8.23` / Drizzle `0.45` | Cloud SQL PostgreSQL persistence (`europe-west2`) with typed schema (`src/db/schema.ts`) and atomic SQL transactions |
| **Auth (Optional)** | Firebase Auth & Admin SDK | `firebase` `13.5` / `firebase-admin` `14.7` | Optional Bearer token verification (`optionalAuth`) attaching verified `authorUid` without blocking anonymous workspace access |

---

## Engineering Proof: Why These Techniques Were Used

Every architectural choice in this repository solves a concrete engineering trade-off rather than adding complexity for its own sake.

### 1. Atomic PostgreSQL Transactions for Ordering & Batch Triage (`src/db/todos.ts`)
- **Technique**: Both `reorderTodos()` and `batchUpdateTodos()` execute inside `db.transaction(async (tx) => ...)` using `inArray(todos.id, ids)`.
- **Why & Proof**:
  - In a multi-client workspace, concurrent inserts or deletions can leave a client's drag-and-drop `orderedIds` array slightly stale. `reorderTodos` queries all existing IDs inside the transaction, sanitizes out deleted IDs, appends any newly inserted IDs that weren't in the client snapshot, and writes contiguous `position` integers atomically—eliminating split-brain or duplicate sort orders.
  - Batch actions (`complete`, `reopen`, `priority`, `add-tag`, `remove-tag`) mutate up to `500` selected rows in one round-trip and broadcast a single `todos:batch-updated` event rather than firing `N` parallel HTTP `PATCH` requests.

### 2. Bounded `jsonb` Arrays for Tags & Links vs. Extra Join Tables (`src/db/schema.ts`)
- **Technique**: `tags` (`TodoTag[]`) and `links` (`TodoLink[]`) are stored as typed `jsonb` columns directly on `todos` with server- and serializer-enforced limits (`<= 8` entries per task).
- **Why & Proof**:
  - Every `GET /api/todos` query fetches the complete task DTO (`tags`, `links`, `priority`, `dueAt`, `reminderAt`) in a **single indexed scan** (`ORDER BY position ASC, inserted_at DESC, id DESC`) without N+1 queries or multi-table `JOIN` hydration overhead.
  - Deduplication (`Set` by lowercase tag name / canonical URL) and strict length caps (`24` chars per tag, `60` chars per link label, `2048` chars per URL) keep row size predictable and deterministic.

### 3. Single-Port Express + `ws` Architecture with Optimistic UI (`server.ts`, `src/App.tsx`)
- **Technique**: `WebSocketServer({ server, path: '/ws' })` attaches directly to the same Node `http.Server` running Express and Vite (`server.listen(3000)`).
- **Why & Proof**:
  - Sharing port `3000` avoids cross-origin WebSocket proxy issues in cloud containers and iframes while letting REST mutations immediately call `broadcast(...)` to all open sockets (`todo:created`, `todo:updated`, `todo:deleted`, `todos:reordered`, `todos:batch-updated`, `todos:batch-deleted`, `todos:cleared`, `presence:update`).
  - On the client, toggling completion or reordering applies **optimistically** for instant feedback (`0ms` perceived latency), rolls back cleanly if an error occurs, uses exponential backoff on WebSocket disconnects, and triggers a REST catch-up sync via `visibilitychange` whenever a background tab becomes active again.

### 4. Defense-in-Depth URL & Payload Security (`server.ts`, `src/lib/taskMeta.ts`)
- **Technique**: Three-stage URL sanitization + explicit request bounds + sanitized error responses.
- **Why & Proof**:
  - Reference URLs could be abused via `javascript:` or `data:` XSS payloads if rendered blindly in `<a href>`. Both `normalizeClientLinkUrl` (client), `parseSingleLink` (`server.ts`), and `normalizeLinks` (`src/db/todos.ts`) parse inputs with the standard `URL` parser and strictly whitelist **`http:` and `https:` protocols only** with non-empty valid hostnames.
  - All outbound link badges render with `target="_blank" rel="noopener noreferrer"` to prevent reverse tabnabbing.
  - Request parsing caps JSON payloads at `64kb` (`express.json({ limit: '64kb' })`), bounds titles (`<= 200`), descriptions (`<= 5000`), and batch IDs (`<= 500`), and catches database failures into generic messages without leaking PostgreSQL connection strings or stack traces.

### 5. Zero-Dependency HiDPI `<canvas>` Confetti (`src/components/ConfettiBurst.tsx`)
- **Technique**: Self-contained HTML5 `<canvas>` particle engine scaled to `Math.min(window.devicePixelRatio || 1, 2)` instead of adding an external animation library.
- **Why & Proof**:
  - Delivers 3-cannon celebratory bursts (`116` particles with simulated 3D tilt flutter, air drag, gravity, and `dt` frame-rate normalization) with **zero extra npm dependencies**.
  - Respects `window.matchMedia('(prefers-reduced-motion: reduce)')` and automatically cancels its `requestAnimationFrame` loop and clears listeners once all particles settle—consuming `0%` CPU when idle.
  - Controlled in `src/App.tsx` via `prevViewSnapshotRef`, which tracks incomplete task IDs per active view signature (`filter`, `priorityFilter`, `tagFilter`, `searchQuery`) so confetti triggers **only** when the user transitions a non-empty active view down to `0` remaining tasks (never on page load, tab switches, or deletes).

### 6. Zero-FOUC Dark Mode & Singleton Connection Pool (`index.html`, `src/index.css`, `src/db/index.ts`)
- **Technique**: Synchronous inline `<head>` theme script + Tailwind v4 `@custom-variant dark (&:where(.dark, .dark *))`, paired with `global._postgresPool` (`max: 10`, `connectionTimeoutMillis: 15000`).
- **Why & Proof**:
  - Evaluating `localStorage.getItem('todos-theme')` and `prefers-color-scheme` synchronously before `/src/main.tsx` mounts eliminates dark-mode white flash (FOUC) on initial paint.
  - Reusing `global._postgresPool` ensures Cloud SQL PostgreSQL connections stay bounded (`max: 10`) across dev middleware reloads and parallel requests.

---

## REST API & WebSocket Reference

### HTTP Endpoints

| Method | Endpoint | Purpose | Request / Query Options |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/todos` | List tasks ordered by manual `position` | `?status=active\|completed\|upcoming\|overdue`, `?priority=urgent\|high\|medium\|low`, `?tag=name`, `?q=search` |
| `GET` | `/api/todos/:id` | Retrieve a single task by numeric ID | Path param `:id` (positive integer) |
| `POST` | `/api/todos` | Create a new task | `{ title, description?, completed?, priority?, tags?, links?, dueAt?, reminderAt? }` |
| `PATCH` / `PUT` | `/api/todos/:id` | Partially or fully update a task | Any subset of `{ title, description, completed, priority, tags, links, dueAt, reminderAt }` |
| `POST` | `/api/todos/batch` | Atomically mutate or delete multiple tasks | `{ ids: number[], action: 'complete'\|'reopen'\|'priority'\|'add-tag'\|'remove-tag'\|'delete', ... }` |
| `POST` | `/api/todos/reorder` | Persist manual drag-and-drop task order | `{ orderedIds: number[] }` |
| `POST` | `/api/todos/clear-completed` | Delete all completed tasks | None |
| `DELETE` | `/api/todos/:id` | Delete a single task | Path param `:id` |

### WebSocket Sync Events (`/ws`)

All mutations broadcast structured JSON events to connected clients:
- `presence:update` — Live count of active workspace connections (`{ activeCount }`)
- `todo:created` / `todo:updated` / `todo:deleted` — Single-task real-time updates
- `todos:reordered` — Authoritative order synchronization (`{ orderedIds }`)
- `todos:batch-updated` / `todos:batch-deleted` / `todos:cleared` — Atomic multi-task state reconciliation

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Cmd / Ctrl + K` | Open Quick Command Palette |
| `N` or `C` | Focus quick-create task composer |
| `/` | Focus search bar (matches title, notes, tags, and link labels/URLs) |
| `J` / `K` or `↑` / `↓` | Move focus down / up through visible tasks |
| `X` or `Space` | Toggle completion on focused task |
| `S` / `Shift + Click` | Toggle multi-select on focused task / select contiguous range |
| `E` or `Enter` | Open inline editor for focused task |
| `Alt + ↑` / `Alt + ↓` | Move focused task up / down in manual order |
| `Backspace` / `Delete` | Delete focused task |
| `1` – `5` | Switch views (`1` All, `2` Active, `3` Upcoming, `4` Overdue, `5` Completed) |
| `D` | Toggle Dark / Light theme |
| `Esc` | Cancel editing, clear multi-selection, or blur active input |

---

## Local Development & Scripts

```bash
# Install dependencies
npm install

# Run full-stack Express + Vite + WebSocket dev server on port 3000
npm run dev

# Type-check with TypeScript (zero errors expected)
npm run lint

# Build production frontend bundle into dist/
npm run build

# Run production server
npm start
```

> **Environment Variables**: Configure database credentials (`SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`) and optional Firebase credentials in your environment before running against Cloud SQL PostgreSQL. See `.env.example` for reference.