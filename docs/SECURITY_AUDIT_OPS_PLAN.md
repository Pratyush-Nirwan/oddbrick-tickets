# Security, Audit, and Operations Plan (`v1.0.0`, excluding 2FA & OIDC SSO)

This plan covers the **Security, Audit, and Operations** `v1.0.0` features in `oddbrick-tickets` (excluding TOTP 2FA and OIDC SSO):
1. **Audit log viewer**
2. **Passkeys (WebAuthn)**
3. **Scheduled backup and restore UI**

All implementations follow `AGENTS.md` (native Windows 10/11 & Linux, LF line endings, no Docker, Node.js `.mjs`/`.ts` scripts only, `shell: false`, `sanitizeFilename()`, MinIO as the sole attachment storage, and `npm run loading:check` UI compliance). No new runtime dependencies are required; everything uses Node.js built-ins (`node:crypto`, WebCrypto, `pg_dump`/`pg_restore`), Drizzle ORM, Zod, and the already-installed `@aws-sdk/client-s3`.

---

## 1. Schema & Idempotent Drizzle Migrations

The latest migration in `drizzle/` is `0013_backfill_ticket_created_activities.sql`. New migrations use `--> statement-breakpoint` and idempotent SQL (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`).

### `0014_audit_logs.sql` — `audit_logs`
Append-only security and operations audit trail:
- `id`: `uuid primary key default gen_random_uuid()`
- `org_id`: `uuid references orgs(id) on delete set null`
- `actor_id`: `uuid references users(id) on delete set null`
- `actor_email`: `text` (captured at write time so history survives user deletion)
- `action`: `text not null`
- `target_type`: `text` (`user`, `org`, `team`, `project`, `board`, `system_settings`, `passkey`, `backup_job`, `export`, `session`)
- `target_id`: `text`
- `ip_address`: `text`
- `user_agent`: `text`
- `metadata`: `jsonb not null default '{}'::jsonb` (redacted; never stores secrets, private keys, or session tokens)
- `created_at`: `timestamptz not null default now()`
- Indexes:
  - `audit_logs_org_created_idx` on `(org_id, created_at desc)`
  - `audit_logs_actor_created_idx` on `(actor_id, created_at desc)`
  - `audit_logs_action_created_idx` on `(action, created_at desc)`

### `0015_passkeys.sql` — `user_passkeys` and `auth_challenges`
- **`user_passkeys` table**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `user_id`: `uuid not null references users(id) on delete cascade`
  - `credential_id`: `text not null unique` (base64url)
  - `public_key_spki`: `text not null` (base64url DER SPKI public key from COSE EC2/RSA/OKP key)
  - `cose_alg`: `integer not null` (`-7` ES256, `-257` RS256, `-8` EdDSA)
  - `counter`: `integer not null default 0`
  - `transports`: `jsonb not null default '[]'::jsonb`
  - `name`: `text not null default 'Passkey'`
  - `last_used_at`: `timestamptz`
  - `created_at`: `timestamptz not null default now()`
  - Index: `user_passkeys_user_idx` on `(user_id)`
- **`auth_challenges` table** (short-lived server-side store for WebAuthn registration/authentication challenges):
  - `id`: `uuid primary key default gen_random_uuid()`
  - `kind`: `text not null` (`webauthn_register`, `webauthn_auth`)
  - `user_id`: `uuid references users(id) on delete cascade`
  - `challenge_hash`: `text not null unique` (SHA-256 of challenge)
  - `payload`: `jsonb not null default '{}'::jsonb`
  - `expires_at`: `timestamptz not null`
  - `created_at`: `timestamptz not null default now()`
  - Index: `auth_challenges_expires_idx` on `(expires_at)`

### `0016_backup_jobs.sql` — `backup_jobs`
- `id`: `uuid primary key default gen_random_uuid()`
- `org_id`: `uuid references orgs(id) on delete set null`
- `kind`: `text not null` (`manual` | `scheduled`)
- `status`: `text not null` (`pending` | `running` | `completed` | `failed` | `verified`)
- `size_bytes`: `bigint`
- `checksum_sha256`: `text`
- `storage_path`: `text` (sanitized archive filename via `sanitizeFilename()`)
- `verified_at`: `timestamptz`
- `error_message`: `text`
- `created_by`: `uuid references users(id) on delete set null`
- `created_at`: `timestamptz not null default now()`
- Index: `backup_jobs_created_idx` on `(created_at desc)`

---

## 2. Audit Event Taxonomy & `recordAuditLog`

`src/lib/audit-log.ts` exports `recordAuditLog(input, tx?)` which accepts an optional Drizzle transaction or defaults to `db`. Outside critical transactions, it catches internal DB errors without failing the primary request, and strips/redacts sensitive keys (`password`, `secret`, `token`, `privateKey`, `sessionToken`, `csrfToken`).

### Event Taxonomy
- **Auth & Sessions**: `auth.login.success`, `auth.login.failure`, `auth.logout`, `auth.force_signout`, `auth.password.reset`, `auth.password.change`, `auth.passkey.login`
- **Passkeys**: `passkey.registered`, `passkey.renamed`, `passkey.removed`
- **RBAC & Org/Team**: `org.role.changed`, `team.role.changed`, `user.created`, `user.deactivated`, `user.reactivated`
- **Exports & Analytics**: `export.system_data`, `export.audit_logs`, `export.analytics_csv`
- **System**: `system.settings.updated`
- **Backups & Danger Zone**: `backup.created`, `backup.verified`, `backup.downloaded`, `backup.restored`, `backup.pruned`, `danger.action.executed`

### API & UI
- `GET /api/system/audit-logs`: `requireOrgAdmin` enforced. Supports `page`, `pageSize`, `action`, `actorId`, `from`, `to`, `q`, and `format=csv` (using `sanitizeFilename()`).
- `src/components/system/AuditLogSection.tsx`: Filter bar, paginated table, CSV export button, `SkeletonRegion` with `Surface` + `--sk-*` geometry-matched skeletons, error boundary with Retry, and empty state.

---

## 3. Passkeys (WebAuthn) — No 2FA, No OIDC SSO

- Challenge generation (`crypto.randomBytes(32)`) stored in `auth_challenges` (5-minute TTL).
- Registration (`POST /api/auth/passkeys/register/options`, `POST /api/auth/passkeys/register/verify`) verifies `clientDataJSON` (`type === "webauthn.create"`, challenge match, exact `origin` match), `authData` (`rpIdHash`, UP/UV flags, attested credential COSE key converted to SPKI).
- Authentication (`POST /api/auth/passkeys/login/options`, `POST /api/auth/passkeys/login/verify`) verifies `clientDataJSON` (`type === "webauthn.get"`, challenge match, exact `origin`), `authData` (`rpIdHash`, UP flag, monotonic `signCount`), and ECDSA/RSA/EdDSA signature via `node:crypto.verify`, then issues a normal session via `attachAuthCookies`.
- Management (`GET/PATCH/DELETE /api/auth/passkeys/[id]`) enforces authenticated user ownership (`user_passkeys.user_id === auth.user.id`).
- UI: "Sign in with Passkey" button on the login screen + Passkeys management panel in user account/security settings.

---

## 4. Backup & Restore Architecture

- **`src/lib/backups.ts`**:
  - Creates self-contained backup archives containing `database.dump` (`pg_dump -F c` with `shell: false`), MinIO object blobs + manifest via `@aws-sdk/client-s3`, and `manifest.json` with per-file SHA-256 checksums.
  - Computes archive `checksumSha256` and `sizeBytes`, persists to `backup_jobs`.
  - `verifyBackup(id)` recomputes SHA-256 against `checksumSha256` and validates archive structure, setting `status = 'verified'` and `verifiedAt`.
  - Retention pruning removes oldest backups beyond `retentionCount` and emits `backup.pruned`.
  - Scheduled backups run inside `src/lib/worker.ts` (`backgroundWorker` periodic task) using `BackupSettings` in `system_settings`.
  - All filenames pass through `sanitizeFilename()`; `pg_dump` and `pg_restore` always use `shell: false` with argument arrays.
- **Routes**:
  - `GET/POST/PATCH /api/system/backups`
  - `GET /api/system/backups/[id]/download`
  - `POST /api/system/backups/[id]/verify`
  - `POST /api/system/backups/[id]/restore` (`requireOrgAdmin` + CSRF + explicit confirmation)
- **UI**: `src/components/system/DataBackupSection.tsx` updated with schedule controls, manual backup trigger, verification status badges, download, and guarded restore modal (`Surface` skeletons, error boundary, empty state).

---

## 5. Open Decisions to Confirm Before Coding

1. **Passkey Login UX**: Should "Sign in with Passkey" support passwordless discoverable-credential login (no email required, browser prompts available passkeys) as well as optional email-prefilled passkey login?
2. **Live Restore Guard**: Should `POST /api/system/backups/[id]/restore` run checksum + manifest validation (dry-run) by default and require an explicit UI confirmation phrase (`RESTORE`) + `confirmLiveRestore: true` before executing `pg_restore` and MinIO object restore?
