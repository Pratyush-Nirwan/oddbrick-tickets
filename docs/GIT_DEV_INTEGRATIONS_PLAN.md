# Git and Developer Integrations Plan (`v1.0.0`)

This plan covers the final three `v1.0.0` features in `oddbrick-tickets`:
1. **Inbound GitHub and GitLab webhooks**
2. **Email-to-ticket and public intake form**
3. **Personal API tokens**

All implementations follow `AGENTS.md` (native Windows 10/11 & Linux, LF line endings, no Docker, Node.js `.mjs`/`.ts` scripts only, `npm run loading:check` UI compliance, strict server-side RBAC, constant-time signature/token verification, and secret redaction). No new runtime dependencies are required.

---

## 1. Schema & Idempotent Drizzle Migrations

Latest migration is `0020_saved_views.sql`. New migrations (`0021`–`0023`) use `--> statement-breakpoint` and idempotent SQL (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`).

### `0021_inbound_git_webhooks.sql` — `inbound_git_webhooks`
- `id`: `uuid primary key default gen_random_uuid()`
- `org_id`: `uuid not null references orgs(id) on delete cascade`
- `board_id`: `uuid not null references boards(id) on delete cascade`
- `provider`: `text not null` (`github` | `gitlab`)
- `name`: `text not null`
- `secret_ciphertext`: `text not null` (AES-256-GCM via `encryptSetupToken`)
- `secret_iv`: `text not null`
- `secret_auth_tag`: `text not null`
- `secret_key_version`: `integer not null default 1`
- `auto_transition`: `boolean not null default false`
- `review_column_id`: `uuid references columns(id) on delete set null`
- `done_column_id`: `uuid references columns(id) on delete set null`
- `enabled`: `boolean not null default true`
- `created_by_id`: `uuid references users(id) on delete set null`
- `created_at`: `timestamptz not null default now()`
- Index: `inbound_git_webhooks_org_provider_idx` on `(org_id, provider, enabled)`

### `0022_intake_forms.sql` — `intake_forms`
- `id`: `uuid primary key default gen_random_uuid()`
- `org_id`: `uuid not null references orgs(id) on delete cascade`
- `board_id`: `uuid not null references boards(id) on delete cascade`
- `column_id`: `uuid not null references columns(id) on delete cascade`
- `slug`: `text not null unique`
- `title`: `text not null`
- `description`: `text not null default ''`
- `default_priority`: `text not null default 'medium'`
- `labels`: `text[] not null default '{}'`
- `token_hash`: `text not null` (SHA-256 of form/bridge token)
- `enabled`: `boolean not null default true`
- `created_by_id`: `uuid references users(id) on delete set null`
- `created_at`: `timestamptz not null default now()`
- Index: `intake_forms_org_idx` on `(org_id, enabled)`

### `0023_personal_access_tokens.sql` — `personal_access_tokens`
- `id`: `uuid primary key default gen_random_uuid()`
- `user_id`: `uuid not null references users(id) on delete cascade`
- `name`: `text not null`
- `token_prefix`: `text not null` (first 12 chars for display, e.g. `ob_pat_a1b2c`)
- `token_hash`: `text not null unique` (SHA-256 of raw `ob_pat_...` token)
- `scopes`: `text[] not null default '{read}'` (`read` | `write`)
- `last_used_at`: `timestamptz`
- `expires_at`: `timestamptz`
- `created_at`: `timestamptz not null default now()`
- Index: `personal_access_tokens_user_idx` on `(user_id)`

---

## 2. Inbound GitHub & GitLab Webhooks
- `POST /api/webhooks/inbound/[provider]?webhookId=<id>` (or header/query lookup):
  - Reads raw body text, decrypts webhook secret, and verifies `X-Hub-Signature-256` (`sha256=<hmac>`) for GitHub or `X-Gitlab-Token` for GitLab using `crypto.timingSafeEqual`.
  - Extracts ticket keys (`/\b([A-Z][A-Z0-9]+-\d+)\b/g`) from commit messages, PR/MR titles, and PR/MR descriptions, scoped strictly to the configured `org_id` (and `board_id` if transition is enabled).
  - Attaches PR/MR/commit URL idempotently to `ticket_links` and records `ticket.link_added` activity.
  - When `auto_transition` is enabled, transitions matching tickets on `board_id` on PR/MR open (`review_column_id`) or merge (`done_column_id`).
- Admin CRUD under `/api/system/integrations/inbound` (`requireAdminAuth` + `recordAuditLog`), rendered in `IntegrationsSection.tsx`.

---

## 3. Email-to-Ticket & Public Intake Form
- Public page `/intake/[slug]` fetches sanitized form metadata (`title`, `description`, `enabled` — never exposing org/board/column IDs or tokens) via `GET /api/intake/[slug]`.
- `POST /api/intake/[slug]` validates the per-form token (header `x-intake-token` or body `token`) + IP rate limit, creates a ticket in the target `board_id` / `column_id` with sanitized title/description/submitter metadata, and returns only `{ ok: true, ticketKey }`.
- `POST /api/intake/email` accepts normalized email-bridge JSON (`slug`, `token`, `from`, `subject`, `text`) with the same token verification, rate limiting, and sanitized ticket creation.
- Admin CRUD under `/api/system/intake-forms` (`requireAdminAuth` + `recordAuditLog`), rendered in `IntegrationsSection.tsx`.

---

## 4. Personal API Tokens
- Tokens use format `ob_pat_<32 hex chars>`, stored as `SHA-256(token)` in `personal_access_tokens`, and revealed once on `POST /api/auth/tokens`.
- `requireRequestAuth` (`src/lib/http.ts`) checks `Authorization: Bearer ob_pat_...`:
  - Hashes token, verifies row exists, `expires_at` is null or future, and `users.isDeactivated === false`.
  - Enforces scope: `read` allows `GET`/`HEAD` only (`403 INSUFFICIENT_TOKEN_SCOPE` on mutations); `write` allows `GET`/`HEAD`/`POST`/`PUT`/`PATCH`/`DELETE`.
  - Skips CSRF check for Bearer PAT requests (cookies are not used).
  - Updates `last_used_at` opportunistically and enforces all existing RBAC checks (`requireBoardRole`, `requireTicketRole`, `requireOrgAdmin`) for `user_id`.
- User management UI in `UserSettingsModal.tsx` (`API Tokens` tab).

---

## 5. Open Decisions to Confirm Before Coding
1. **Inbound webhook column transitions**: When `auto_transition` is enabled on an inbound GitHub/GitLab webhook, should PR/MR open/merge transitions bypass `developer`/`tester` sub-role column restrictions (system automation) or require the webhook creator's role?
2. **Intake form authentication**: Should `/intake/[slug]` require the submitter (or embed URL) to pass the form's shared intake token, or allow an admin toggle for public/unauthenticated submissions with rate limiting?
3. **Personal API token expiration**: Should PATs support selectable expiration presets (`30 days`, `90 days`, `1 year`, `No expiration`) with `90 days` as the default?

