# Ticketing and Workflow Plan (`v1.0.0`)

This plan covers the five **Ticketing and Workflow** `v1.0.0` features in `oddbrick-tickets`:
1. **Ticket dependencies and subtasks**
2. **Sprints and cycles**
3. **Ticket templates and recurring tickets**
4. **Bulk actions and multi-select**
5. **Saved views and custom filters**

All implementations follow `AGENTS.md` (native Windows 10/11 & Linux, LF line endings, no Docker, Node.js `.mjs`/`.ts` scripts only, `npm run loading:check` UI compliance, strict server-side RBAC + CSRF). No new runtime dependencies are required.

---

## 1. Schema & Idempotent Drizzle Migrations

Latest migration is `0016_backup_jobs.sql`. New migrations (`0017`–`0020`) use `--> statement-breakpoint` and idempotent SQL (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`).

### `0017_dependencies_subtasks.sql`
- **`ticket_dependencies`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `blocker_ticket_id`: `uuid not null references tickets(id) on delete cascade`
  - `blocked_ticket_id`: `uuid not null references tickets(id) on delete cascade`
  - `created_by_id`: `uuid references users(id) on delete set null`
  - `created_at`: `timestamptz not null default now()`
  - Unique index `(blocker_ticket_id, blocked_ticket_id)` + `CHECK (blocker_ticket_id <> blocked_ticket_id)`
  - Indexes on `blocker_ticket_id` and `blocked_ticket_id`
- **`ticket_subtasks`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `ticket_id`: `uuid not null references tickets(id) on delete cascade`
  - `title`: `text not null`
  - `completed`: `boolean not null default false`
  - `position`: `integer not null default 0`
  - `created_by_id`: `uuid references users(id) on delete set null`
  - `created_at`: `timestamptz not null default now()`
  - `updated_at`: `timestamptz not null default now()`
  - Index on `(ticket_id, position)`

### `0018_sprints.sql`
- **`sprints`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `board_id`: `uuid not null references boards(id) on delete cascade`
  - `name`: `text not null`
  - `goal`: `text not null default ''`
  - `status`: `text not null default 'upcoming'` (`upcoming` | `active` | `completed`)
  - `start_date`: `timestamptz`
  - `end_date`: `timestamptz`
  - `completed_at`: `timestamptz`
  - `created_by_id`: `uuid references users(id) on delete set null`
  - `created_at`: `timestamptz not null default now()`
  - `updated_at`: `timestamptz not null default now()`
  - Index on `(board_id, status)`
- **`tickets.sprint_id`**: `uuid references sprints(id) on delete set null` + index `(board_id, sprint_id)`

### `0019_templates_recurring.sql`
- **`ticket_templates`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `board_id`: `uuid not null references boards(id) on delete cascade`
  - `name`: `text not null`
  - `title_template`: `text not null default ''`
  - `description_template`: `text not null default ''`
  - `priority`: `text not null default 'medium'`
  - `labels`: `text[] not null default '{}'`
  - `subtasks`: `jsonb not null default '[]'::jsonb` (array of `{ title: string }`)
  - `created_by_id`: `uuid references users(id) on delete set null`
  - `created_at`: `timestamptz not null default now()`
  - `updated_at`: `timestamptz not null default now()`
- **`recurring_tickets`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `board_id`: `uuid not null references boards(id) on delete cascade`
  - `column_id`: `uuid not null references columns(id) on delete cascade`
  - `template_id`: `uuid references ticket_templates(id) on delete set null`
  - `name`: `text not null`
  - `title`: `text not null`
  - `description`: `text not null default ''`
  - `priority`: `text not null default 'medium'`
  - `labels`: `text[] not null default '{}'`
  - `assignee_id`: `uuid references users(id) on delete set null`
  - `cadence`: `text not null` (`daily` | `weekly` | `monthly`)
  - `interval_value`: `integer not null default 1`
  - `enabled`: `boolean not null default true`
  - `next_run_at`: `timestamptz not null`
  - `last_run_at`: `timestamptz`
  - `created_by_id`: `uuid references users(id) on delete set null`
  - `created_at`: `timestamptz not null default now()`
  - Index on `(enabled, next_run_at)`

### `0020_saved_views.sql`
- **`saved_views`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `org_id`: `uuid not null references orgs(id) on delete cascade`
  - `board_id`: `uuid references boards(id) on delete cascade`
  - `user_id`: `uuid not null references users(id) on delete cascade`
  - `name`: `text not null`
  - `query`: `jsonb not null default '{}'::jsonb` (serialized `BoardFilterState`)
  - `pinned`: `boolean not null default true`
  - `position`: `integer not null default 0`
  - `created_at`: `timestamptz not null default now()`
  - Index on `(user_id, org_id, position)`

---

## 2. Cycle Detection, Subtasks, and Badges
- Adding `blocker -> blocked` runs BFS/DFS over `ticket_dependencies` inside the board/project to reject direct self-loops and transitive cycles (`400 DEPENDENCY_CYCLE`).
- Subtask progress (`completed / total`) and active `blockedByCount` (where blocker ticket is not in a `done` column) are returned in board/list ticket payloads for Kanban card & List row badges.
- Ticket Detail UI adds a Dependencies section (`Blocks` / `Blocked by` picker) and a Checklist Subtasks section (add, toggle, reorder, delete).

---

## 3. Sprints & Cycles
- Board supports `upcoming`, `active`, and `completed` sprints; at most one `active` sprint per board at a time.
- Completing a sprint (`POST /api/sprints/[sprintId]/complete`) marks it `completed`, records `completedAt`, and optionally rolls over unfinished tickets (not in `done` columns) to a target `upcoming` sprint or backlog (`sprintId = null`).
- Burndown & velocity endpoint computes daily remaining vs ideal burn for the active/selected sprint and completed-ticket velocity across recent completed sprints.

---

## 4. Templates & Worker-Scheduled Recurring Tickets
- `New Ticket` modal includes a template picker that pre-fills title, description, priority, labels, and optional checklist subtasks.
- `src/lib/worker.ts` runs `runDueRecurringTickets()` as a maintenance task: claims due `recurring_tickets` rows atomically (`UPDATE ... WHERE enabled = true AND next_run_at <= now() AND next_run_at = expected`), creates the ticket via `createTicket()`, and advances `next_run_at` so duplicate tickets are never created.

---

## 5. Bulk Actions & Saved Views
- `POST /api/boards/[boardId]/tickets/bulk` validates `ticketIds` belong to `boardId`, enforces `requireBoardRole(..., "member")`, and executes `move`, `assign`, `label`, `priority`, `sprint`, or `archive` with ticket activity logging.
- `Shift`-click (range) and `Cmd`/`Ctrl`-click (toggle) on Kanban cards or List rows opens a floating bulk action bar.
- Sidebar **Saved Views** lists pinned `saved_views` for the active user/org and applies their `BoardFilterState` in one click.

---

## 6. Open Decisions to Confirm Before Coding
1. **Slash command names** (`/link` is reserved for GitHub/GitLab URLs): use `/depends` (or `/blocks`) for dependencies, `/subtask` for adding a subtask, and `/sprint` for assigning/filtering sprints?
2. **Blocked ticket transition rule**: When a ticket has unresolved blockers, should moving it to a `done` column show a warning/allow with override, or hard-block the move until blockers are resolved?
3. **Recurring ticket schedule granularity**: Is `daily` / `weekly` / `monthly` (with configurable `intervalValue` and `nextRunAt` start timestamp) sufficient, without needing raw cron expressions?
