"use client";

import { useState, useEffect, useCallback } from "react";
import {
  CheckCircle2,
  Copy,
  Database,
  Download,
  HardDrive,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  Skeleton,
  SkeletonChip,
  SkeletonRegion,
  Surface,
} from "@/components/ui/skeleton";
import { RegionErrorBoundary } from "@/components/ui/motion";
import type { BackupCommands } from "./types";

interface BackupJobItem {
  id: string;
  kind: "manual" | "scheduled";
  status: "pending" | "running" | "completed" | "failed" | "verified";
  sizeBytes: number | null;
  checksumSha256: string | null;
  storagePath: string | null;
  verifiedAt: string | null;
  errorMessage: string | null;
  createdAt: string;
}

interface BackupScheduleSettings {
  enabled: boolean;
  intervalHours: number;
  retentionCount: number;
  includeMinio: boolean;
}

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function BackupListSkeleton() {
  return (
    <Surface
      variant="surface"
      data-testid="backup-list-skeleton"
      aria-hidden="true"
      className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] overflow-hidden"
    >
      {[0, 1, 2].map((row) => (
        <div
          key={row}
          className="flex items-center justify-between gap-3 border-b border-[var(--pw-border)] px-4 py-3 last:border-b-0"
        >
          <div className="flex items-center gap-3">
            <SkeletonChip width={78} height={22} />
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-2.5 w-28" />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-6 w-16" />
            <Skeleton className="h-6 w-16" />
          </div>
        </div>
      ))}
    </Surface>
  );
}

export function DataBackupSection({
  csrfToken = "",
  showToast,
}: {
  csrfToken?: string;
  showToast: (m: string, type?: "success" | "error" | "info") => void;
}) {
  const [commands, setCommands] = useState<BackupCommands | null>(null);
  const [loading, setLoading] = useState(true);

  const [jobs, setJobs] = useState<BackupJobItem[]>([]);
  const [schedule, setSchedule] = useState<BackupScheduleSettings>({
    enabled: false,
    intervalHours: 24,
    retentionCount: 7,
    includeMinio: true,
  });
  const [backupsLoading, setBackupsLoading] = useState(true);
  const [backupsError, setBackupsError] = useState<string | null>(null);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  const [restoreTarget, setRestoreTarget] = useState<BackupJobItem | null>(null);
  const [restoreConfirmPhrase, setRestoreConfirmPhrase] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [dryRunMessage, setDryRunMessage] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/system/data/commands")
      .then((r) => r.json())
      .then((d) => setCommands(d.commands))
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, []);

  const loadBackups = useCallback(async () => {
    setBackupsLoading(true);
    setBackupsError(null);
    try {
      const res = await fetch("/api/system/backups");
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to load backups");
      }
      setJobs(Array.isArray(data.jobs) ? data.jobs : []);
      if (data.settings) {
        setSchedule(data.settings);
      }
    } catch (err) {
      setBackupsError(err instanceof Error ? err.message : "Failed to load backups");
    } finally {
      setBackupsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBackups();
  }, [loadBackups]);

  const authHeaders = () => {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (csrfToken) h["x-csrf-token"] = csrfToken;
    return h;
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSchedule(true);
    try {
      const res = await fetch("/api/system/backups", {
        method: "PATCH",
        headers: authHeaders(),
        body: JSON.stringify(schedule),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save backup schedule");
      setSchedule(data.settings);
      showToast("Backup schedule updated", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to update schedule", "error");
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    try {
      const res = await fetch("/api/system/backups", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ includeMinio: schedule.includeMinio }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Backup creation failed");
      showToast("Backup archive created", "success");
      await loadBackups();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Backup creation failed", "error");
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleVerifyBackup = async (id: string) => {
    setVerifyingId(id);
    try {
      const res = await fetch(`/api/system/backups/${id}/verify`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Verification failed");
      showToast("Backup SHA-256 checksum verified", "success");
      await loadBackups();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Verification failed", "error");
    } finally {
      setVerifyingId(null);
    }
  };

  const handleRestore = async (confirmLiveRestore: boolean) => {
    if (!restoreTarget) return;
    setRestoring(true);
    setDryRunMessage(null);
    try {
      const res = await fetch(`/api/system/backups/${restoreTarget.id}/restore`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          confirmLiveRestore,
          confirmPhrase: confirmLiveRestore ? restoreConfirmPhrase : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Restore failed");
      if (data.dryRun) {
        const count = data.manifest?.files?.length ?? 0;
        setDryRunMessage(`Dry-run verified: SHA-256 checksum & ${count} archive file(s) valid.`);
        await loadBackups();
      } else {
        showToast("Live restore completed", "success");
        setRestoreTarget(null);
        setRestoreConfirmPhrase("");
        await loadBackups();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Restore failed", "error");
    } finally {
      setRestoring(false);
    }
  };

  return (
    <RegionErrorBoundary regionName="data and backup">
      <div className="space-y-6">
        <div className="border-b border-[var(--pw-border)] pb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--pw-ink)]">
              Data Export & Backup Operations
            </h2>
            <p className="text-xs text-[var(--pw-ink-secondary)]">
              Schedule verified PostgreSQL and MinIO backups, download organization archives, or run guarded restores.
            </p>
          </div>
          <button
            type="button"
            disabled={creatingBackup}
            onClick={handleCreateBackup}
            data-testid="create-backup-btn"
            className="inline-flex items-center gap-1.5 rounded bg-[var(--pw-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--pw-accent-hover)] disabled:opacity-50"
          >
            <Database className="h-3.5 w-3.5" />
            {creatingBackup ? "Creating Backup..." : "Create Backup Now"}
          </button>
        </div>

        {/* Scheduled Backups & History */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 text-xs">
          <form
            onSubmit={handleSaveSchedule}
            className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-xs text-[var(--pw-ink)]">
                Automated Backup Schedule
              </h3>
              <HardDrive className="h-4 w-4 text-[var(--pw-ink-tertiary)]" />
            </div>

            <label className="flex items-center justify-between gap-2 py-1 cursor-pointer">
              <span className="text-[var(--pw-ink)]">Enable worker schedule</span>
              <input
                type="checkbox"
                checked={schedule.enabled}
                onChange={(e) => setSchedule((s) => ({ ...s, enabled: e.target.checked }))}
              />
            </label>

            <label className="flex items-center justify-between gap-2 py-1 cursor-pointer">
              <span className="text-[var(--pw-ink)]">Include MinIO attachments</span>
              <input
                type="checkbox"
                checked={schedule.includeMinio}
                onChange={(e) => setSchedule((s) => ({ ...s, includeMinio: e.target.checked }))}
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="block text-[11px] text-[var(--pw-ink-secondary)]">Interval (hours)</span>
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={schedule.intervalHours}
                  onChange={(e) =>
                    setSchedule((s) => ({
                      ...s,
                      intervalHours: Math.max(1, Number(e.target.value) || 24),
                    }))
                  }
                  className="w-full rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-2 py-1.5 text-xs tabular-nums text-[var(--pw-ink)]"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[11px] text-[var(--pw-ink-secondary)]">Keep last N</span>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={schedule.retentionCount}
                  onChange={(e) =>
                    setSchedule((s) => ({
                      ...s,
                      retentionCount: Math.max(1, Number(e.target.value) || 7),
                    }))
                  }
                  className="w-full rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-2 py-1.5 text-xs tabular-nums text-[var(--pw-ink)]"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={savingSchedule}
              className="w-full rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-3 py-1.5 text-xs font-medium text-[var(--pw-ink)] hover:bg-[var(--pw-surface-muted)] disabled:opacity-50"
            >
              {savingSchedule ? "Saving..." : "Save Schedule"}
            </button>
          </form>

          <div className="lg:col-span-2 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-xs text-[var(--pw-ink)]">
                Backup Archives & Verification
              </h3>
              <button
                type="button"
                onClick={loadBackups}
                className="inline-flex items-center gap-1 rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-2 py-1 text-[11px] text-[var(--pw-ink)] hover:bg-[var(--pw-surface-muted)]"
              >
                <RefreshCw className="h-3 w-3" />
                Refresh
              </button>
            </div>

            {backupsError && (
              <div className="rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
                <span>{backupsError}</span>
                <button
                  type="button"
                  onClick={loadBackups}
                  className="rounded border border-red-500/40 px-2 py-1 text-[11px] font-medium hover:bg-red-500/10"
                >
                  Retry
                </button>
              </div>
            )}

            <SkeletonRegion
              isLoading={backupsLoading}
              hasData={jobs.length > 0 || Boolean(backupsError)}
              skeleton={<BackupListSkeleton />}
            >
              {jobs.length === 0 ? (
                <div className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] p-6 text-center">
                  <Database className="mx-auto h-6 w-6 text-[var(--pw-ink-tertiary)] mb-2" />
                  <p className="text-xs font-medium text-[var(--pw-ink)]">No backups created yet</p>
                  <p className="mt-1 text-[11px] text-[var(--pw-ink-secondary)]">
                    Trigger a manual backup above or enable scheduled worker backups.
                  </p>
                </div>
              ) : (
                <div className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] divide-y divide-[var(--pw-border)]">
                  {jobs.map((job) => (
                    <div
                      key={job.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              job.status === "verified"
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : job.status === "failed"
                                ? "bg-red-500/15 text-red-700 dark:text-red-300"
                                : "bg-[var(--pw-surface-muted)] text-[var(--pw-ink-secondary)]"
                            }`}
                          >
                            {job.status === "verified" && <CheckCircle2 className="h-3 w-3" />}
                            {job.status}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--pw-ink)]">
                            {new Date(job.createdAt).toISOString().replace("T", " ").slice(0, 19)} UTC
                          </span>
                          <span className="rounded border border-[var(--pw-border)] px-1.5 py-0.5 text-[10px] text-[var(--pw-ink-secondary)]">
                            {job.kind}
                          </span>
                        </div>
                        <div className="font-mono text-[10px] text-[var(--pw-ink-tertiary)] truncate">
                          {formatBytes(job.sizeBytes)}
                          {job.checksumSha256 ? ` · SHA-256 ${job.checksumSha256.slice(0, 16)}…` : ""}
                          {job.errorMessage ? ` · ${job.errorMessage}` : ""}
                        </div>
                      </div>

                      {job.storagePath && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={verifyingId === job.id}
                            onClick={() => handleVerifyBackup(job.id)}
                            className="inline-flex items-center gap-1 rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-2 py-1 text-[11px] font-medium text-[var(--pw-ink)] hover:bg-[var(--pw-surface-muted)] disabled:opacity-50"
                          >
                            <ShieldCheck className="h-3 w-3" />
                            {verifyingId === job.id ? "Verifying" : "Verify"}
                          </button>
                          <a
                            href={`/api/system/backups/${job.id}/download`}
                            className="inline-flex items-center gap-1 rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-2 py-1 text-[11px] font-medium text-[var(--pw-ink)] hover:bg-[var(--pw-surface-muted)]"
                          >
                            <Download className="h-3 w-3" />
                            Download
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              setRestoreTarget(job);
                              setRestoreConfirmPhrase("");
                              setDryRunMessage(null);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-500/20"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Restore
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </SkeletonRegion>
          </div>
        </div>

        {/* Existing Export & Native CLI Guide */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
          <div className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] p-4 space-y-3">
            <h3 className="font-semibold text-xs text-[var(--pw-ink)]">
              Export Organization Data
            </h3>
            <p className="text-[11px] text-[var(--pw-ink-secondary)]">
              Export tickets, comments, projects, teams, and user metadata (passwords strictly excluded).
            </p>
          <div className="flex items-center gap-2 pt-2">
            <a
              href="/api/system/data/export?format=json"
              data-testid="export-json-btn"
              className="flex items-center gap-1.5 rounded bg-[var(--pw-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--pw-accent-hover)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export as JSON</span>
            </a>
            <a
              href="/api/system/data/export?format=csv"
              data-testid="export-csv-btn"
              className="flex items-center gap-1.5 rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--pw-surface-muted)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export Tickets CSV</span>
            </a>
          </div>
        </div>

        {/* Manual Backup Instructions */}
        <SkeletonRegion
          isLoading={loading}
          hasData={Boolean(commands)}
          loadingLabel="Loading backup commands"
          readyLabel="Backup commands loaded"
          skeleton={
            <Surface variant="surface" className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] p-4 space-y-3" aria-hidden="true">
              <Skeleton className="h-3.5 w-44" />
              <div className="space-y-1.5">
                <Skeleton className="h-3 w-48" />
                <Surface variant="code" className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] p-2">
                  <Skeleton className="h-4 w-full" />
                </Surface>
              </div>
              <div className="space-y-1.5">
                <Skeleton className="h-3 w-40" />
                <Surface variant="code" className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] p-2">
                  <Skeleton className="h-4 w-3/4" />
                </Surface>
              </div>
            </Surface>
          }
        >
          {commands && (
          <div className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] p-4 space-y-3">
            <h3 className="font-semibold text-xs text-[var(--pw-ink)]">
              Manual System Backup Guide
            </h3>
            <div>
              <div className="text-[11px] text-[var(--pw-ink-secondary)] mb-1">
                PostgreSQL Dump Command (Native):
              </div>
              <div className="flex items-center gap-2 rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] p-2">
                <code className="flex-1 font-mono text-[10px] text-[var(--pw-ink)] break-all">
                  {commands.pgDumpCommand}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(commands.pgDumpCommand);
                    showToast("pg_dump command copied");
                  }}
                  className="rounded p-1 text-[var(--pw-ink-secondary)] hover:text-[var(--pw-ink)]"
                  title="Copy command"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div>
              <div className="text-[11px] text-[var(--pw-ink-secondary)] mb-1">
                MinIO Storage Data Directory:
              </div>
              <div className="flex items-center gap-2 rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] p-2">
                <code className="flex-1 font-mono text-[10px] text-[var(--pw-ink)] break-all">
                  {commands.minioDataPath}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(commands.minioDataPath);
                    showToast("MinIO data path copied");
                  }}
                  className="rounded p-1 text-[var(--pw-ink-secondary)] hover:text-[var(--pw-ink)]"
                  title="Copy path"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
          )}
        </SkeletonRegion>
      </div>

      {restoreTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Restore backup"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-lg border border-[var(--pw-border)] bg-[var(--pw-surface)] p-5 shadow-lg space-y-4 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-amber-500 shrink-0" />
                <h3 className="text-sm font-semibold text-[var(--pw-ink)]">
                  Verify & Restore Backup
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRestoreTarget(null)}
                aria-label="Close restore dialog"
                className="rounded p-1 text-[var(--pw-ink-secondary)] hover:bg-[var(--pw-surface-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-[11px] text-[var(--pw-ink-secondary)]">
              Run a non-destructive dry-run check first, or type <code className="font-mono font-semibold text-[var(--pw-ink)]">RESTORE</code> to overwrite the current PostgreSQL database and MinIO objects with this archive.
            </p>

            {dryRunMessage && (
              <div className="rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-300">
                {dryRunMessage}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-[var(--pw-ink)]">
                Confirmation phrase (for live restore)
              </label>
              <input
                type="text"
                value={restoreConfirmPhrase}
                onChange={(e) => setRestoreConfirmPhrase(e.target.value)}
                placeholder="Type RESTORE"
                className="w-full rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-2.5 py-1.5 text-xs font-mono text-[var(--pw-ink)]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={restoring}
                onClick={() => handleRestore(false)}
                className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-3 py-1.5 text-xs font-medium text-[var(--pw-ink)] hover:bg-[var(--pw-surface-muted)] disabled:opacity-50"
              >
                {restoring ? "Verifying" : "Dry-Run Verify"}
              </button>
              <button
                type="button"
                disabled={restoring || restoreConfirmPhrase.trim() !== "RESTORE"}
                onClick={() => handleRestore(true)}
                className="rounded bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40"
              >
                {restoring ? "Restoring..." : "Run Live Restore"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </RegionErrorBoundary>
  );
}

// ==========================================
// SECTION L: DANGER ZONE
// ==========================================
