# Organization-wide Admin Analytics Plan (`/analytics`)

## 1. Scope & Access Control
- **Route**: `/analytics` (`src/app/analytics/page.tsx` + `src/app/analytics/loading.tsx`), rendered inside `TicketsApp` (`initialSection="org-analytics"`) so the left sidebar, search/command palette, theme toggle, and notifications remain present.
- **Left Rail**: **Org Analytics** nav item placed in the left rail footer directly above **System Configuration**, rendered only when `activeOrg?.orgRole === "admin"`.
- **Slash Command**: `/analytics` (`minRole: "admin"`) in `src/lib/commands/registry.ts` and `src/components/CommandPalette.tsx`.
- **API**: `GET /api/orgs/[orgId]/analytics?range=7d|30d|90d&teamId=&projectId=&format=csv`.
  - Server-side enforcement via `requireOrgAdmin(auth.user.id, orgId)` (`401` unauthenticated, `403` for `viewer`, `member`, `lead`, or outsiders).
  - `teamId` and `projectId` filters are validated to belong to `orgId` (returning `404`/`400` if mismatched).

## 2. Query Plan & Indexes
- Reuses existing indexes on `tickets` (`tickets_board_archived_idx`), `ticket_activities` (`ticket_activities_ticket_created_idx`, `ticket_activities_action_created_idx`), `columns`, `teams`, `projects`, `boards`, `ticket_comments`, and `ticket_links`.
- Single-pass aggregation in `src/lib/analytics/org-analytics.ts`:
  1. Fetch org teams, projects, boards, columns (filtered by `teamId` / `projectId` when specified).
  2. Fetch `tickets` for the scoped boards (`id, boardId, projectId, teamId, columnId, key, title, priority, assigneeId, archivedAt, createdAt, dueDate, updatedAt`).
  3. Fetch `ticket_activities` (`ticket.created`, `ticket.moved`, `ticket.archived`, `ticket.restored`) for those tickets ordered by `createdAt ASC, id ASC`, plus activity counts by `action`/`details->>'source'` and `ticket_comments` / `ticket_links` counts in range.
  4. Compute current window `[rangeStart, now]` and immediately preceding prior window `[priorStart, rangeStart)` for prior-period deltas (`deltaPct`).
- **Cache & ETag**:
  - In-memory TTL cache (`30s`) keyed by `${orgId}:${range}:${teamId || "all"}:${projectId || "all"}:${timezone}`.
  - Invalidated whenever `invalidateBoardAnalyticsCache()` is called (including `recordTicketActivity` and column mutations).
  - Weak/strong SHA-1 `ETag` header + `304 Not Modified` support.

## 3. Metric Definitions (Reusing `src/lib/analytics/definitions.ts`)
- **Cycle Time / Lead Time / Throughput / Time in Column / WIP / Incomplete History**: exact same definitions as `computeBoardAnalytics`.
- **Prior-period `deltaPct`**: `prev === null || prev === 0 ? null : Math.round(((curr - prev) / prev) * 1000) / 10`.
- **Schedule Health**: non-archived tickets not in a `done` column with `dueDate` in org timezone (`< todayYmd` -> `overdueCount`, `todayYmd..+7d` -> `dueSoonCount`).
- **Priority & Risk**: open non-done ticket counts by `priority`, plus `urgentHighOverdue`, `urgentHighUnassigned`, and `staleOver14d` (no activity/update in >14 days).
- **CSV Export (`?format=csv`)**: uses `sanitizeFilename()` from `src/lib/platform.ts`, includes summary KPIs, team/board matrix, and contributor breakdown without exposing secrets or ticket description text.

## 4. UI States & Charts (`src/components/OrgAnalyticsView.tsx`)
- Inline accessible SVG + CSS only (zero chart libraries):
  1. Filter bar (`7d`/`30d`/`90d`, Team, Project, timezone badge, Export CSV).
  2. 6-card Executive KPI strip with prior-period delta badges and `ANALYTICS_DEFINITIONS` popovers.
  3. **Created vs. Completed** dual-series weekly SVG chart + **Stage Distribution by Team** segmented bars.
  4. **Team Speed vs. Output** 2D Quadrant SVG scatter plot + expandable **Team → Board** table.
  5. **Bottleneck Stages** full-width `ResizeObserver` SVG line graph + **Priority & Risk** SVG donut chart with at-risk callouts.
  6. **Engineering Activity & Rework** source breakdown + top reopened tickets list.
  7. **Org Contributors** ranked leaderboard cards with SVG ring gauges + workload balance bars.
- Every chart includes a **View as table** toggle, `SkeletonRegion` (`150ms` delay / `300ms` hold, stale-while-revalidate), `Surface` skeletons, `OrgAnalyticsErrorBoundary` with Retry, and empty states.

## 5. Verification Plan
- `tests/org-analytics.test.ts`: RBAC (`401`/`403`/`200`), cross-org isolation, prior-period deltas, team/project filters, incomplete history exclusion, CSV export, ETag `304`.
- `npm run typecheck`, `npm run lint` (`eslint` + `loading:check`), `npm run readme:check`, `npm run version:check`, Vitest suites, `oddbrick-tickets-website` `npm run verify`, and light/dark desktop (`1440px`) + mobile (`375px`) inspection.
