# Changelog

All notable changes to Tickets by Oddbrick are documented in this file. Read the scannable release pages in the [Tickets by Oddbrick Changelog docs](https://tickets.oddbrick.in/documentation/changelog/) or check the [v1.0.0 Roadmap](website/src/content/docs/documentation/project/roadmap.mdx) for upcoming work.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html), with a bold product scope tag at the start of every entry.

## [Unreleased]

- **Security:** Return HTTP 400 on invalid UUIDs or null bytes, sanitize attachment filenames in DB, and serialize board ticket moves.

## [v0.9.0-beta] - 2026-12-03

### Highlights
- **Feature-complete for v1.0.0:** `v0.9.0-beta` includes every feature planned for `v1.0.0`; the only remaining step before `v1.0.0` is real-world testing across live systems and organizations. Try it on your own system and report any issues on [GitHub Issues](https://github.com/Pratyush-Nirwan/oddbrick-tickets/issues) or [LinkedIn](https://www.linkedin.com/in/pratyush-nirwan/).
- Tickets by Oddbrick now ships List/Table views, My Work, Board & Org Analytics, Sprints, Dependencies & Subtasks, Templates & Recurring Tickets, Bulk Actions, and Saved Views.
- Security and operations now include WebAuthn passkeys, scoped Personal API Tokens, an Audit Log viewer, and scheduled Backup & Restore UI.
- External intake is now supported via HMAC-verified inbound GitHub/GitLab webhooks, `/intake/[slug]` public forms, and `/api/intake/email`.

### Added
- **Boards:** Added `Shift`/`Cmd`/`Ctrl`-click multi-select bulk actions and pinned sidebar Saved Views.
- **Boards:** Added a cross-board `/my-work` workspace with Assigned, Watching, Created, Due soon, and Overdue tabs.
- **Boards:** Added a sortable, paginated, inline-editable List and Table board view plus `/view list` command.
- **Boards:** Added admin-only `/analytics` organization-wide telemetry, team/board matrix, risk mix, and CSV export.
- **Boards:** Added board Cycle Time, Lead Time, Throughput, Time in Column, and WIP metrics with SVG charts and table toggles.
- **Boards:** Added board sprints (`upcoming`, `active`, `completed`), ticket rollover, burndown/velocity charts, and `/sprint` command.
- **Tickets:** Added board ticket templates and worker-scheduled daily/weekly/monthly recurring ticket generation.
- **Tickets:** Added cycle-checked ticket dependencies, checklist subtasks, board badges, and `/depends` + `/subtask` commands.
- **Tickets:** Added token-protected `/intake/[slug]` public bug-report forms and `/api/intake/email` bridge.
- **Tickets:** Hardened single-writer ticket activity logs, workflow column categories, and historical backfill migration.
- **System Configuration:** Added append-only security audit logging, `/api/system/audit-logs`, and a filterable CSV-exportable Audit Log viewer.
- **System Configuration:** Added organization timezone setting and default column workflow categories in Appearance settings.
- **System Configuration:** Added scheduled PostgreSQL and MinIO backup archives, SHA-256 verification, download, and guarded restore UI.
- **Security:** Added scoped personal access tokens (`ob_pat_...`) with Bearer auth and Account Settings UI.
- **Security:** Added WebAuthn passkey registration, management, and passwordless sign-in alongside email and password.
- **Webhooks:** Added HMAC/token-verified inbound GitHub & GitLab webhooks for auto-linking PRs/commits and transitions.
- **Interface:** Added custom `404` and `500` error boundary pages with retry and workspace recovery actions.
- **Interface:** Replaced the stacked org list with a compact org switcher dropdown and streamlined the workspace sidebar.

### Fixed
- **Installer:** Updated `getMigrationStatus` and diagnostics to track migrations `0012` through `0023`.
- **Security:** Closed `POST /api/auth/register` on un-setup instances so public registration cannot bypass the Admin Setup Token.
- **Interface:** Added modal `Escape` dismissal, control `aria-label` attributes, keyboard-focusable columns, and contrast fixes.

## [v0.8.1-beta] - 2026-11-28

### Highlights
- Patchwork now has a new angled ticket logo across the website header, footer, favicons, and Open Graph previews.
- Every public page on `tickets.oddbrick.in` now ships per-section Open Graph cards, JSON-LD structured data, and sitemap indexing.
- The website now features a streamlined header, a multi-column footer with a Made in India tribute, and mobile tap-target fixes.

### Added
- **Documentation:** Added a multi-column site footer with release info and Made in India tribute.
- **Documentation:** Added per-section Open Graph images, sitemap defaults, and JSON-LD SEO metadata ([docs](/introduction/overview/)).

### Changed
- **Documentation:** Moved the website and docs to `oddbrick-tickets-website` (`tickets.oddbrick.in`) and linked in-app docs externally.
- **Documentation:** Replaced the generic grid mark with an angled ticket logo across headers, favicons, and Open Graph cards.
- **Documentation:** Streamlined the site header with borderless controls, a GitHub Star link, and mobile responsiveness.
## [v0.8.0-beta] - 2026-11-24

### Highlights
- You can now watch tickets, `@mention` teammates with real-time notifications, and see live viewers and typing indicators on tickets.
- You can now send immediate or digest SMTP emails and signed outbound webhooks to Slack, Discord, Mattermost, or custom HTTP endpoints.
- Every loading state now uses surface-derived OKLCH skeletons with command bar inline argument pills and compact ticket header controls.

### Upgrade notes
1. Apply database migration `0011_collab_notifications.sql` (`npm run db:migrate`) for watchers, notifications, outbox, and webhooks.
2. Background jobs run in-process by default (`WORKER_MODE=embedded`); set `WORKER_MODE=separate` and run `npm run worker` for standalone workers.

### Added
- **Documentation:** Added Open Graph social preview metadata and linked Collaboration, Email, and Webhook guides in the docs sidebar ([docs](/introduction/overview/)).
- **Notifications:** Added `@mentions`, real-time notification bell inbox, `/notifications`, and `/read-all` ([docs](/user-guide/notifications-and-mentions/)).
- **Notifications:** Added real-time ticket viewer avatars and typing indicators with user and org privacy toggles ([docs](/user-guide/presence/)).
- **Notifications:** Added ticket watchers, auto-watch rules, `/watch`, `/unwatch`, `/mute`, and `watching:me` ([docs](/user-guide/watching-tickets/)).
- **Email:** Added optional SMTP immediate and digest emails with signed one-click unsubscribe and masked delivery logs ([docs](/admin-guide/email-smtp/)).
- **Webhooks:** Added signed outbound webhooks (Generic, Slack, Discord, Mattermost) with SSRF protection and retries ([docs](/admin-guide/webhooks/)).

### Changed
- **Tickets:** Moved Status and Priority dropdowns under Assignee and Due Date, with a compact split Watch icon dropdown in the header ([docs](/user-guide/tickets-and-collaboration/)).
- **Command bar:** Slash command arguments now appear as inline labeled fields, such as `title: ...`, that fill as you type ([docs](/user-guide/command-palette/)).
- **Documentation:** Redesigned Changelog pages with an unboxed timeline and scope-grouped release notes ([docs](/changelog/)).
- **Documentation:** Redesigned the Docs home page with a compact status bar, unboxed guide directory, and theme-aware board previews.
- **Documentation:** Redesigned the landing, Features, and Get Started pages with unboxed editorial layout and scroll-driven motion.
- **Documentation:** Redesigned the Roadmap with unboxed status lists and an SVG architecture diagram ([docs](/project/roadmap/)).
- **Notifications:** Streamlined the bell inbox with inline tabs, archived view, icon-only row actions, and whole-panel motion ([docs](/user-guide/notifications-and-mentions/)).
- **Interface:** Replaced loading text and blank states with surface-derived OKLCH skeletons and automated loading enforcement ([docs](/development/ui-motion-and-loading/)).

### Fixed
- **Tickets:** Fixed MentionTextarea render loop on fallback candidates, SSE presence equality checks, and non-admin Status width overflow ([docs](/user-guide/tickets-and-collaboration/)).
- **System Configuration:** Improved webhook warning contrast in light mode to meet WCAG AA and added empty-state-free skeletons ([docs](/admin-guide/webhooks/)).
## [v0.7.1-beta] - 2026-11-16

### Highlights
- You can now install Patchwork with only Node.js and git using the new Easy mode default.
- You can now manage PostgreSQL, MinIO, and the app together via `npm run start`, `npm run stop`, and `npm run status`.

### Added
- **Installer:** Added a process supervisor for `npm run start`, `npm run stop`, and `npm run status` with automatic crash recovery ([docs](/getting-started/quick-start/)).
- **Installer:** Added Easy mode as the default install path, auto-provisioning PostgreSQL 18 and MinIO with only Node.js and git ([docs](/getting-started/installation/)).
- **Installer:** Added localhost vs. network exposure prompts, proxy support, and an offline cache route for MinIO ([docs](/getting-started/installation/)).
- **Documentation:** Added project website and documentation package at `/documentation` ([docs](/introduction/overview/)).
- **Documentation:** Added the v1.0.0 roadmap ([docs](/project/roadmap/)).
## [v0.7.0-beta] - 2026-11-15

### Highlights
- You can now run Patchwork natively on Windows and Linux with multi-team Kanban boards, Calendar view, and real-time sync.
- You can now use the Spotlight command bar (`Ctrl+K` / `Cmd+K`) with slash commands, inline ghost hints, and scoped full-text search.
- You can now browse official documentation directly inside the app at `/documentation`.

### Upgrade notes
1. Back up your PostgreSQL database, `.env`, and MinIO data directory before upgrading ([docs](/operations/backups-and-upgrades/)).
2. Pull the release, install dependencies (`npm ci`), and apply database migrations (`npm run db:migrate`).
3. Rebuild and restart the server (`npm run build && npm run start`).

### Added
- **Boards:** Added live board synchronization over PostgreSQL real-time notifications and Server-Sent Events ([docs](/user-guide/workspace-and-boards/)).
- **Boards:** Added multi-team hierarchy, Kanban drag-and-drop with WIP gauges, and a Calendar view ([docs](/user-guide/workspace-and-boards/)).
- **Search:** Added MinIO presigned file attachments with text extraction and scoped PostgreSQL full-text search ([docs](/user-guide/search-and-filters/)).
- **Command bar:** Added `/docs [topic]` and a Documentation search entry, plus links from login, sidebar, setup wizard, and installer ([docs](/user-guide/command-palette/)).
- **Command bar:** Added the Spotlight palette (`Ctrl+K` / `Cmd+K`) with slash commands, inline ghost hints, `/help`, and command history ([docs](/user-guide/command-palette/)).
- **Setup wizard:** Added the native CLI installer, encrypted one-time Admin Setup Token, and multi-step Setup Wizard with CSV import ([docs](/getting-started/setup-wizard/)).
- **System Configuration:** Added single-source versioning (`v0.7.0-beta`), health version metadata, sidebar display, and upgrade checks ([docs](/operations/monitoring-and-maintenance/)).
- **System Configuration:** Added the admin dashboard for users, hierarchy, roles, security, storage, search, integrations, and data export ([docs](/admin-guide/system-configuration/)).
- **Security:** Added server-enforced RBAC with admin, lead, member, and viewer roles plus developer and tester sub-roles ([docs](/reference/roles-and-permissions/)).
- **Documentation:** Added embedded documentation at `/documentation` with scoped CSP, caching, and standalone or embedded builds ([docs](/introduction/overview/)).
- **Documentation:** Added security reporting, contributing guidelines, changelog, PR template, and automated docs publishing ([docs](/project/license-and-contributing/)).
- **Documentation:** Added the Astro Starlight documentation site with generated references, coverage checks, and automated screenshots ([docs](/introduction/overview/)).
- **Performance:** Added shared UI motion primitives, geometry-matched skeleton loaders, error boundaries, and a Reduce motion toggle ([docs](/user-guide/shortcuts-and-themes/)).

[Unreleased]: https://github.com/Pratyush-Nirwan/oddbrick-tickets/compare/v0.9.0-beta...HEAD
[v0.9.0-beta]: https://github.com/Pratyush-Nirwan/oddbrick-tickets/compare/v0.8.1-beta...v0.9.0-beta
[v0.8.1-beta]: https://github.com/Pratyush-Nirwan/oddbrick-tickets/compare/v0.8.0-beta...v0.8.1-beta
[v0.8.0-beta]: https://github.com/Pratyush-Nirwan/oddbrick-tickets/compare/v0.7.1-beta...v0.8.0-beta
[v0.7.1-beta]: https://github.com/Pratyush-Nirwan/oddbrick-tickets/compare/v0.7.0-beta...v0.7.1-beta
[v0.7.0-beta]: https://github.com/Pratyush-Nirwan/oddbrick-tickets/releases/tag/v0.7.0-beta
