# Views & Analytics Implementation Plan

## 1. Current Ticket Mutation Audit (`ticket_activities`)

| Path / Caller | Mutation | Logs Activity Today | Current Metadata / Gaps |
|---|---|---|---|
| `src/lib/tickets.ts` -> `createTicket` (via `POST /api/boards/[boardId]/tickets` & `/new` command) | Create ticket | Yes (`ticket.created`) | Stores `key`, `title`, `columnId`, `priority`. Missing `columnName`, `source`, `schemaVersion`. |
| `src/lib/tickets.ts` -> `updateTicket` (via `PATCH /api/tickets/[ticketId]` & `/assign`, `/priority`, `/due`, `/rename`) | Update fields (`title`, `description`, `priority`, `labels`, `assigneeId`, `dueDate`) | Partial (`ticket.updated`) | Logs one combined `{ changes }` row for all fields instead of structured per-field events (`ticket.priority_changed`, `ticket.assignee_changed`, `ticket.due_date_changed`). Missing `source` & `schemaVersion`. |
| `src/lib/tickets.ts` -> `moveTicket` (via `POST /api/tickets/[ticketId]/move` & `/move`, `/status` commands) | Move column / reorder | Partial (`ticket.moved`) | Logs even on same-column reorder (`fromColumnId === toColumnId`) with `fromPosition`/`toPosition`. Missing `source` (`drag` \| `inline` \| `command` \| `api`), `schemaVersion`. Same-column moves pollute transition analytics unless filtered or skipped for same-column no-op. |
| `src/lib/tickets.ts` -> `archiveTicket` (via `/archive` command & `DangerZoneSection`?) | Archive ticket | Yes (`ticket.archived`) | Uses client `new Date()` instead of DB `now()`. Missing `source`, `schemaVersion`. No `restoreTicket` / `ticket.restored` path yet. |
| `src/app/api/system/danger/route.ts` / `DangerZoneSection.tsx` | Bulk archive / danger operations | Check needed | Must route through `recordTicketActivity` if mutating tickets directly. |
| `src/lib/hierarchy/columns.ts` -> `updateColumn`, `reorderColumns`, `deleteColumn` | Column rename, reorder, delete, category edit | No | Does not record column metadata/category changes; `deleteColumn` cascades `tickets` if tickets remain in deleted column. |
| `src/lib/comments.ts`, `attachments.ts`, `links.ts` | Comments, attachments, links | Yes | Uses `recordActivity` inside `db.transaction`. |
| `scripts/seed.mjs` | Demo/large seed | Partial / minimal | Needs deterministic 90-day transition history, bottlenecks, reopens, due dates, and WIP over-limit board. |

## 2. Proposed Activity Event Model & Writer

- **Single writer:** `recordTicketActivity(input, tx)` in `src/lib/tickets.ts` (extending existing `recordActivity` inside `db.transaction`, using SQL `now()` for `createdAt`).
- **Zod-validated `details` with `schemaVersion: 1`:**
  - `ticket.created`: `{ schemaVersion: 1, key, title, columnId, columnName, priority, source, synthetic?: boolean }`
  - `ticket.moved`: `{ schemaVersion: 1, fromColumnId, toColumnId, fromColumnName, toColumnName, source: "drag" | "inline" | "command" | "api" }` (only logged when `fromColumnId !== toColumnId`; same-column reorder updates `position` without polluting `ticket_activities` transitions)
  - `ticket.priority_changed`: `{ schemaVersion: 1, from, to, source }`
  - `ticket.assignee_changed`: `{ schemaVersion: 1, fromUserId, toUserId, source }`
  - `ticket.due_date_changed`: `{ schemaVersion: 1, fromDate, toDate, source }`
  - `ticket.archived` / `ticket.restored`: `{ schemaVersion: 1, columnId, columnName, source }`
  - `ticket.updated`: kept for `title`, `description`, `labels` (one row per changed field or structured diff, no-op skipped).
- **Multi-field updates:** One `ticket_activities` row per changed field inside the same transaction.
- **No-ops:** Same-value updates and same-column moves do not write activity rows.
- **Append-only:** No `UPDATE`/`DELETE` on `ticket_activities` in application code.

## 3. Shared Definitions (`src/lib/analytics/definitions.ts`)

- **Column `category`:** `"todo" | "active" | "done"`.
  - Backfill heuristic: rightmost column or name matching `done|closed|complete|released|shipped` -> `"done"`; leftmost column or name matching `backlog|todo|to do|triage|new` -> `"todo"`; otherwise `"active"`.
- **Lead Time:** `tickets.created_at` to the most recent `ticket.moved` timestamp entering a `done` column (ticket must currently reside in a `done` column).
- **Cycle Time:** First `ticket.moved` timestamp entering an `active` column to that same latest `done` completion timestamp. Tickets that never entered an `active` column count for lead time only. Reopened tickets (moved out of `done` and later back to `done`) use their latest completion and increment `reopenedCount`.
- **Throughput:** Count of completed tickets per week (Monday-start in org timezone, fallback `"UTC"`), over `7d` / `30d` / `90d` ending `now()`, including zero-count weeks.
- **Time in Column:** Sum of dwell time per column across visits from consecutive column transitions (plus open interval up to `now()` for tickets currently in the column, flagged `hasOpenIntervals: true`), reported as average and standard median in hours.
- **WIP:** Count of non-archived tickets per column vs `columns.wipLimit` (`null` if unset), flagged `overLimit: count > wipLimit`.
- **Incomplete History:** Tickets missing `ticket.created` or with unreconstructable transitions are counted in `incompleteHistoryCount` and excluded from time metrics.

## 4. Schema Changes & Migrations

1. **`0012_column_category_and_activity_indexes.sql`**:
   - Add `columns.category TEXT NOT NULL DEFAULT 'active'` (`CHECK (category IN ('todo', 'active', 'done'))`).
   - Backfill existing `columns.category` using the heuristic.
   - Add `ticket_activities` index `ticket_activities_action_created_idx (action, created_at)` alongside existing `(ticket_id, created_at)` and `tickets_board_archived_idx (board_id, archived_at, column_id)` + `tickets_assignee_due_idx (assignee_id, archived_at, due_date)` for My Work & Analytics.
   - Add `orgs.timezone` or `AppearanceSettingsSchema.timezone` (IANA string, default `"UTC"`).
2. **`0013_backfill_ticket_created_activities.sql`** (idempotent, batched):
   - Insert synthetic `ticket.created` rows (`details.synthetic = true`, `created_at = tickets.created_at`) for any ticket missing a `ticket.created` activity row, using earliest known `fromColumnId` or current `tickets.column_id`.

## 5. Endpoints & UI States

- **Endpoints:**
  - `GET /api/boards/[boardId]/tickets` — server-side sorted & paginated list query (`sort`, `dir`, `cursor`/`offset`, `limit`, plus existing board filters) for List & Table view (`< 150ms`).
  - `GET /api/my-work?tab=assigned|created|due&cursor=&limit=&boardId=&priority=` — RBAC-scoped cross-board query + tab counts (`assignedCount`, `createdCount`, `dueCount`).
  - `GET /api/boards/[boardId]/analytics?range=7d|30d|90d` — SQL CTE + `LEAD()` window query, `ETag` + short-lived server cache invalidated on board activity writes.
- **UI States (`loading:check` compliant):**
  - Geometry-matched `Surface` skeletons (`--sk-*` tokens) for List table rows, My Work list, and Analytics KPI + chart cards.
  - Error boundaries with Retry, explicit empty states, anti-flash timing (`150ms` delay / `300ms` min hold), stale-while-revalidate progress indicator, `prefers-reduced-motion`, and `320px`–`1920px` light/dark support.

## 6. Performance Plan & Test Plan

- **Indexes & Query Budgets:** Verify SQL plans via `EXPLAIN` on large seed (5,000+ tickets / 50,000+ activities): List `< 150ms`, My Work `< 150ms`, Analytics `< 400ms` uncached / `< 50ms` cached.
- **Test Coverage:** Vitest unit tests (`definitions.ts`, sort comparators, activity writer, transaction rollback, backfill), API integration tests (RBAC matrix, pagination, cache invalidation, `incompleteHistoryCount`), and Playwright E2E (List, My Work, Analytics, `/view list`, `/view analytics`, `/my-work`, 375px/1440px light/dark, `viewer` read-only, axe, latency skeletons).

## 7. Open Decisions (Confirm Before Phase 1)

1. **Column workflow `category`:** Confirm adding `columns.category` (`todo` / `active` / `done`) with the backfill heuristic and editing in Column Settings + System Configuration default columns.
2. **Org time zone:** `AppearanceSettingsSchema` currently has `dateTimeFormat` but no `timezone`. Confirm adding `timezone` (default `"UTC"`, validated IANA string) in Appearance/Organization settings.
3. **List view pagination:** Confirm server-side pagination (`GET /api/boards/[boardId]/tickets` with "Load more" skeleton rows, keeping `Ctrl+F` usable on loaded rows) over client-side virtualization.
4. **Roadmap `shippedIn` version:** What version string should `roadmap.yaml` use for `shippedIn` once these ship (e.g., `v0.9.0-beta`), or leave `in-progress` until release?
