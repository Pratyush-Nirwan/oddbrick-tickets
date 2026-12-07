"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw, Search, ShieldCheck } from "lucide-react";
import { Skeleton, SkeletonChip, SkeletonRegion, Surface } from "@/components/ui/skeleton";
import { RegionErrorBoundary } from "@/components/ui/motion";
import {
  AUDIT_ACTIONS,
  formatAuditDetails,
  formatAuditTarget,
  getAuditActionLabel,
} from "@/lib/audit-actions";

interface AuditLogEntry {
  id: string;
  orgId: string | null;
  actorId: string | null;
  actorEmail: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

interface PaginationState {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

function AuditLogSkeleton() {
  return (
    <Surface
      variant="surface"
      data-testid="audit-log-skeleton"
      aria-hidden="true"
      className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] overflow-hidden"
    >
      {[0, 1, 2, 3, 4, 5].map((row) => (
        <div
          key={row}
          className="flex items-center justify-between gap-3 border-b border-[var(--ob-border)] px-4 py-3 last:border-b-0"
        >
          <div className="flex items-center gap-3 min-w-0">
            <SkeletonChip width={128} height={22} />
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-44" />
              <Skeleton className="h-2.5 w-28" />
            </div>
          </div>
          <div className="hidden sm:flex items-center gap-3">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-32" />
          </div>
        </div>
      ))}
    </Surface>
  );
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getActionBadgeClass(action: string): string {
  if (action.includes("failure") || action.startsWith("danger.")) {
    return "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300";
  }
  if (action.startsWith("backup.")) {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }
  if (action.startsWith("passkey.") || action === "auth.passkey.login") {
    return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300";
  }
  return "border-[var(--ob-border)] bg-[var(--ob-bg)] text-[var(--ob-ink)]";
}

export function AuditLogSection({
  showToast,
}: {
  showToast: (msg: string, type?: "success" | "error" | "info") => void;
}) {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [pagination, setPagination] = useState<PaginationState>({
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);

  const buildQueryParams = useCallback(
    (includePage: boolean) => {
      const sp = new URLSearchParams();
      if (q.trim()) sp.set("q", q.trim());
      if (actionFilter) sp.set("action", actionFilter);
      if (fromDate) sp.set("from", new Date(`${fromDate}T00:00:00.000Z`).toISOString());
      if (toDate) sp.set("to", new Date(`${toDate}T23:59:59.999Z`).toISOString());
      if (includePage) {
        sp.set("page", String(page));
        sp.set("pageSize", "25");
      }
      return sp;
    },
    [q, actionFilter, fromDate, toDate, page]
  );

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const sp = buildQueryParams(true);
      const res = await fetch(`/api/system/audit-logs?${sp.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to load audit logs");
      }
      setLogs(Array.isArray(data.logs) ? data.logs : []);
      if (data.pagination) {
        setPagination(data.pagination);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit logs");
    } finally {
      setLoading(false);
    }
  }, [buildQueryParams]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const handleExportCsv = () => {
    const sp = buildQueryParams(false);
    sp.set("format", "csv");
    window.location.href = `/api/system/audit-logs?${sp.toString()}`;
    showToast("Audit log CSV export started", "info");
  };

  const handleResetFilters = () => {
    setQ("");
    setActionFilter("");
    setFromDate("");
    setToDate("");
    setPage(1);
  };

  return (
    <RegionErrorBoundary regionName="audit logs">
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[var(--ob-ink)]">Audit Log</h2>
            <p className="text-xs text-[var(--ob-ink-secondary)]">
              Append-only record of authentication events, passkey changes, role updates, exports, backups, and destructive actions.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadLogs}
              className="inline-flex items-center gap-1.5 rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ob-ink)] hover:bg-[var(--ob-surface-muted)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              data-testid="audit-export-csv"
              className="inline-flex items-center gap-1.5 rounded bg-[var(--ob-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--ob-accent-hover)]"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        <div className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] p-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <div className="relative lg:col-span-2">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--ob-ink-tertiary)]" />
              <input
                type="text"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                placeholder="Search actor email, action, or target..."
                aria-label="Search audit logs"
                className="w-full rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] pl-8 pr-2.5 py-1.5 text-xs text-[var(--ob-ink)] focus:outline-none focus:ring-1 focus:ring-[var(--ob-accent)]"
              />
            </div>

            <select
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by action"
              className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2.5 py-1.5 text-xs text-[var(--ob-ink)] focus:outline-none focus:ring-1 focus:ring-[var(--ob-accent)]"
            >
              <option value="">All events</option>
              {AUDIT_ACTIONS.map((act) => (
                <option key={act} value={act}>
                  {getAuditActionLabel(act)}
                </option>
              ))}
            </select>

            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
              aria-label="From date"
              className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2.5 py-1.5 text-xs text-[var(--ob-ink)] focus:outline-none focus:ring-1 focus:ring-[var(--ob-accent)]"
            />

            <div className="flex items-center gap-2">
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setPage(1);
                }}
                aria-label="To date"
                className="w-full rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2.5 py-1.5 text-xs text-[var(--ob-ink)] focus:outline-none focus:ring-1 focus:ring-[var(--ob-accent)]"
              />
              {(q || actionFilter || fromDate || toDate) && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="shrink-0 rounded border border-[var(--ob-border)] px-2 py-1.5 text-xs text-[var(--ob-ink-secondary)] hover:bg-[var(--ob-surface-muted)]"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>

        {error && (
          <div className="rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
            <span>{error}</span>
            <button
              type="button"
              onClick={loadLogs}
              className="rounded border border-red-500/40 px-2 py-1 text-[11px] font-medium hover:bg-red-500/10"
            >
              Retry
            </button>
          </div>
        )}

        <SkeletonRegion
          isLoading={loading}
          hasData={logs.length > 0 || Boolean(error)}
          skeleton={<AuditLogSkeleton />}
        >
          {logs.length === 0 ? (
            <div className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] p-8 text-center">
              <ShieldCheck className="mx-auto h-7 w-7 text-[var(--ob-ink-tertiary)] mb-2" />
              <p className="text-xs font-medium text-[var(--ob-ink)]">
                No matching audit events
              </p>
              <p className="mt-1 text-xs text-[var(--ob-ink-secondary)]">
                Events appear automatically when users sign in, change roles, manage passkeys, export data, or run backups.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--ob-border)] bg-[var(--ob-surface-muted)] text-[11px] font-semibold text-[var(--ob-ink-secondary)]">
                      <th className="px-3 py-2">When</th>
                      <th className="px-3 py-2">Event</th>
                      <th className="px-3 py-2">Who</th>
                      <th className="px-3 py-2">Target</th>
                      <th className="px-3 py-2">Details</th>
                      <th className="px-3 py-2">IP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ob-border)] text-xs">
                    {logs.map((row) => (
                      <tr key={row.id} className="hover:bg-[var(--ob-surface-muted)]/40">
                        <td
                          className="px-3 py-2 whitespace-nowrap text-xs tabular-nums text-[var(--ob-ink-secondary)]"
                          title={row.createdAt}
                        >
                          {formatTimestamp(row.createdAt)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span
                            title={row.action}
                            className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-medium ${getActionBadgeClass(row.action)}`}
                          >
                            {getAuditActionLabel(row.action)}
                          </span>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-[var(--ob-ink)]">
                          {row.actorEmail || row.actorId || "System"}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-xs text-[var(--ob-ink-secondary)]">
                          {formatAuditTarget(row.targetType, row.targetId)}
                        </td>
                        <td
                          className="px-3 py-2 max-w-xs truncate text-xs text-[var(--ob-ink-secondary)]"
                          title={JSON.stringify(row.metadata ?? {})}
                        >
                          {formatAuditDetails(row.metadata)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] text-[var(--ob-ink-tertiary)]">
                          {row.ipAddress || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between text-xs text-[var(--ob-ink-secondary)]">
                <span className="tabular-nums">
                  Showing page {pagination.page} of {pagination.totalPages} ({pagination.total} events)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pagination.page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2.5 py-1 text-xs disabled:opacity-40 hover:bg-[var(--ob-surface-muted)]"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={pagination.page >= pagination.totalPages}
                    onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                    className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2.5 py-1 text-xs disabled:opacity-40 hover:bg-[var(--ob-surface-muted)]"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          )}
        </SkeletonRegion>
      </div>
    </RegionErrorBoundary>
  );
}
