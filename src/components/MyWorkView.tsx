"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CheckSquare,
  Eye,
  EyeOff,
  Inbox,
  RefreshCw,
} from "lucide-react";
import { Surface, Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import { PRIORITY_STYLES } from "@/lib/priority";
import type { TicketItem } from "./workspace/types";

export type MyWorkTab = "assigned" | "watching" | "created" | "due_soon" | "overdue";

export interface MyWorkTicketRow {
  id: string;
  key: string;
  title: string;
  priority: TicketItem["priority"];
  labels: string[];
  dueDate: string | null;
  boardId: string;
  boardName: string;
  projectId: string;
  projectKey: string;
  projectName: string;
  teamId: string;
  teamName: string;
  columnId: string;
  columnName: string;
  columnColor: string;
  columnCategory: string;
  updatedAt: string;
  isOverdue: boolean;
  isDueSoon: boolean;
  isWatching: boolean;
  effectiveRole: "admin" | "lead" | "member" | "viewer";
}

interface MyWorkCounts {
  assigned: number;
  watching: number;
  created: number;
  overdue: number;
  due_soon: number;
}

function MyWorkSkeleton() {
  return (
    <div className="space-y-2" data-testid="my-work-skeleton">
      {Array.from({ length: 6 }).map((_, i) => (
        <Surface
          key={i}
          variant="card"
          className="flex items-center justify-between gap-4 rounded-lg border border-[var(--pw-border)] p-3.5"
        >
          <div className="space-y-2 flex-1">
            <div className="flex items-center gap-2">
              <Skeleton className="h-3.5 w-16" />
              <Skeleton className="h-3.5 w-28" />
            </div>
            <Skeleton className="h-4 w-3/5" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-5 w-20 rounded" />
            <Skeleton className="h-5 w-16 rounded" />
            <Skeleton className="h-4 w-20" />
          </div>
        </Surface>
      ))}
    </div>
  );
}

class MyWorkErrorBoundary extends React.Component<
  { onRetry: () => void; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { onRetry: () => void; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div
          data-testid="my-work-error"
          className="flex flex-col items-center justify-center rounded-lg border border-red-500/30 bg-red-500/5 p-8 text-center"
        >
          <AlertCircle className="mb-2 h-6 w-6 text-[var(--pw-urgent)]" />
          <p className="text-sm font-medium text-[var(--pw-ink)]">
            Something went wrong rendering My Work.
          </p>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false });
              this.props.onRetry();
            }}
            className="mt-3 inline-flex items-center gap-1.5 rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-3 py-1.5 text-xs font-medium text-[var(--pw-ink)] hover:bg-[var(--pw-surface-hover)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function MyWorkView({
  csrfToken = "",
  onSelectTicket,
}: {
  csrfToken?: string;
  onSelectTicket?: (boardId: string, ticketId: string) => void;
}) {
  const [retryKey, setRetryKey] = useState(0);
  return (
    <MyWorkErrorBoundary onRetry={() => setRetryKey((k) => k + 1)}>
      <MyWorkViewInner
        key={retryKey}
        csrfToken={csrfToken}
        onSelectTicket={onSelectTicket}
      />
    </MyWorkErrorBoundary>
  );
}

function MyWorkViewInner({
  csrfToken,
  onSelectTicket,
}: {
  csrfToken: string;
  onSelectTicket?: (boardId: string, ticketId: string) => void;
}) {
  const [tab, setTab] = useState<MyWorkTab>("assigned");
  const [rows, setRows] = useState<MyWorkTicketRow[]>([]);
  const [counts, setCounts] = useState<MyWorkCounts>({
    assigned: 0,
    watching: 0,
    created: 0,
    overdue: 0,
    due_soon: 0,
  });
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [timezone, setTimezone] = useState("UTC");
  const [isLoading, setIsLoading] = useState(true);
  const [isRevalidating, setIsRevalidating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [token, setToken] = useState(csrfToken);
  const hasLoadedOnce = useRef(false);

  useEffect(() => {
    if (token) return;
    fetch("/api/auth/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.csrfToken) setToken(d.csrfToken);
      })
      .catch(() => {
        // ignore
      });
  }, [token]);

  const fetchMyWork = useCallback(
    async (offset = 0, append = false) => {
      if (!append) {
        if (hasLoadedOnce.current) setIsRevalidating(true);
        else setIsLoading(true);
      }
      setErrorMsg(null);
      try {
        const res = await fetch(
          `/api/my-work?tab=${tab}&limit=50&offset=${offset}`,
          { credentials: "same-origin" }
        );
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.message || data.error || "Failed to load My Work");
        }
        hasLoadedOnce.current = true;
        setRows((prev) => (append ? [...prev, ...(data.tickets || [])] : data.tickets || []));
        setCounts(
          data.counts || {
            assigned: 0,
            watching: 0,
            created: 0,
            overdue: 0,
            due_soon: 0,
          }
        );
        setTotal(Number(data.total ?? 0));
        setHasMore(Boolean(data.hasMore));
        if (data.timezone) setTimezone(data.timezone);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load My Work");
      } finally {
        setIsLoading(false);
        setIsRevalidating(false);
      }
    },
    [tab]
  );

  useEffect(() => {
    void fetchMyWork(0, false);
  }, [fetchMyWork]);

  const handlePriorityChange = async (
    ticketId: string,
    priority: TicketItem["priority"]
  ) => {
    setMutatingId(ticketId);
    try {
      const res = await fetch(`/api/tickets/${ticketId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-csrf-token": token,
        },
        body: JSON.stringify({ priority, source: "inline" }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.message || d.error || "Failed to update priority");
      }
      await fetchMyWork(0, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update priority");
    } finally {
      setMutatingId(null);
    }
  };

  const handleUnwatch = async (ticketId: string) => {
    setMutatingId(ticketId);
    try {
      const res = await fetch(`/api/tickets/${ticketId}/watch`, {
        method: "DELETE",
        headers: { "x-csrf-token": token },
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.message || d.error || "Failed to unwatch");
      }
      await fetchMyWork(0, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to unwatch");
    } finally {
      setMutatingId(null);
    }
  };

  const tabs: Array<{ id: MyWorkTab; label: string; count: number; icon: React.ReactNode }> = [
    {
      id: "assigned",
      label: "Assigned",
      count: counts.assigned,
      icon: <CheckSquare className="h-3.5 w-3.5" />,
    },
    {
      id: "watching",
      label: "Watching",
      count: counts.watching,
      icon: <Eye className="h-3.5 w-3.5" />,
    },
    {
      id: "created",
      label: "Created by me",
      count: counts.created,
      icon: <Inbox className="h-3.5 w-3.5" />,
    },
    {
      id: "due_soon",
      label: "Due soon",
      count: counts.due_soon,
      icon: <CalendarClock className="h-3.5 w-3.5" />,
    },
    {
      id: "overdue",
      label: "Overdue",
      count: counts.overdue,
      icon: <AlertTriangle className="h-3.5 w-3.5" />,
    },
  ];

  const emptyMessage: Record<MyWorkTab, string> = {
    assigned: "No open tickets assigned to you across accessible boards.",
    watching: "You are not watching any tickets yet.",
    created: "You have not created any tickets yet.",
    due_soon: "No assigned tickets due in the next 7 days.",
    overdue: "Nothing overdue. You are caught up.",
  };

  return (
    <div className="w-full p-4 sm:p-6 space-y-5" data-testid="my-work-view">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--pw-border)] pb-4">
        <div>
          <h1 className="text-lg font-semibold text-[var(--pw-ink)]">My Work</h1>
          <p className="mt-1 text-xs text-[var(--pw-ink-secondary)]">
            Cross-board personal workspace scoped to your accessible teams · Timezone:{" "}
            <span className="font-mono">{timezone}</span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => void fetchMyWork(0, false)}
          className="inline-flex items-center gap-1.5 rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-3 py-1.5 text-xs font-medium text-[var(--pw-ink)] hover:bg-[var(--pw-surface-hover)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      <div
        role="tablist"
        aria-label="My Work categories"
        className="flex flex-wrap gap-1.5 border-b border-[var(--pw-border)] pb-3"
      >
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`my-work-tab-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium transition ${
                active
                  ? "bg-[var(--pw-accent)] text-white"
                  : "border border-[var(--pw-border)] bg-[var(--pw-surface)] text-[var(--pw-ink-secondary)] hover:text-[var(--pw-ink)]"
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                  active
                    ? "bg-white/20 text-white"
                    : t.id === "overdue" && t.count > 0
                    ? "bg-red-500/15 text-[var(--pw-urgent)] font-bold"
                    : "bg-[var(--pw-surface-muted)] text-[var(--pw-ink-secondary)]"
                }`}
              >
                {t.count}
              </span>
            </button>
          );
        })}
      </div>

      {errorMsg && rows.length === 0 && !isLoading ? (
        <div
          data-testid="my-work-error"
          className="flex flex-col items-center justify-center rounded-lg border border-red-500/30 bg-red-500/5 p-8 text-center"
        >
          <AlertCircle className="mb-2 h-6 w-6 text-[var(--pw-urgent)]" />
          <p className="text-sm font-medium text-[var(--pw-ink)]">{errorMsg}</p>
          <button
            type="button"
            onClick={() => void fetchMyWork(0, false)}
            className="mt-3 inline-flex items-center gap-1.5 rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-3 py-1.5 text-xs font-medium text-[var(--pw-ink)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      ) : (
        <SkeletonRegion
          isLoading={isLoading}
          isRevalidating={isRevalidating}
          hasData={hasLoadedOnce.current || !isLoading}
          loadingLabel="Loading My Work"
          readyLabel="My Work loaded"
          skeleton={<MyWorkSkeleton />}
          testId="my-work-region"
        >
          {rows.length === 0 ? (
            <div
              data-testid="my-work-empty"
              className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--pw-border)] bg-[var(--pw-surface)] p-10 text-center"
            >
              <Inbox className="mb-2 h-7 w-7 text-[var(--pw-ink-tertiary)]" />
              <p className="text-sm font-medium text-[var(--pw-ink)]">
                {emptyMessage[tab]}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {rows.map((item) => {
                const pStyle = PRIORITY_STYLES[item.priority] || PRIORITY_STYLES.none;
                const canMutate = item.effectiveRole !== "viewer";
                const busy = mutatingId === item.id;
                return (
                  <div
                    key={item.id}
                    data-testid={`my-work-row-${item.key}`}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-[var(--pw-border)] bg-[var(--pw-surface)] p-3.5 hover:bg-[var(--pw-surface-hover)] transition ${
                      busy ? "opacity-60" : ""
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--pw-ink-secondary)]">
                        {onSelectTicket ? (
                          <button
                            type="button"
                            onClick={() => onSelectTicket(item.boardId, item.id)}
                            className="font-mono font-semibold text-[var(--pw-accent)] hover:underline"
                          >
                            {item.key}
                          </button>
                        ) : (
                          <Link
                            href={`/?boardId=${item.boardId}&ticketId=${item.id}`}
                            className="font-mono font-semibold text-[var(--pw-accent)] hover:underline"
                          >
                            {item.key}
                          </Link>
                        )}
                        <span>·</span>
                        <span className="truncate">
                          {item.projectName} / {item.boardName}
                        </span>
                        {item.isOverdue && (
                          <span className="inline-flex items-center gap-1 rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--pw-urgent)]">
                            <AlertTriangle className="h-3 w-3" />
                            Overdue
                          </span>
                        )}
                        {!item.isOverdue && item.isDueSoon && (
                          <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                            <CalendarClock className="h-3 w-3" />
                            Due soon
                          </span>
                        )}
                      </div>
                      {onSelectTicket ? (
                        <button
                          type="button"
                          onClick={() => onSelectTicket(item.boardId, item.id)}
                          className="block truncate text-left text-sm font-medium text-[var(--pw-ink)] hover:underline"
                        >
                          {item.title}
                        </button>
                      ) : (
                        <Link
                          href={`/?boardId=${item.boardId}&ticketId=${item.id}`}
                          className="block truncate text-sm font-medium text-[var(--pw-ink)] hover:underline"
                        >
                          {item.title}
                        </Link>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
                      <span className="inline-flex items-center gap-1.5 rounded bg-[var(--pw-surface-muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--pw-ink)]">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: item.columnColor }}
                        />
                        {item.columnName}
                      </span>

                      {canMutate ? (
                        <select
                          aria-label={`Priority for ${item.key}`}
                          value={item.priority}
                          disabled={busy}
                          onChange={(e) =>
                            void handlePriorityChange(
                              item.id,
                              e.target.value as TicketItem["priority"]
                            )
                          }
                          className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-2 py-1 text-xs text-[var(--pw-ink)]"
                        >
                          <option value="urgent">Urgent</option>
                          <option value="high">High</option>
                          <option value="medium">Medium</option>
                          <option value="low">Low</option>
                          <option value="none">None</option>
                        </select>
                      ) : (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${pStyle.badgeClass}`}
                        >
                          {pStyle.label}
                        </span>
                      )}

                      {item.dueDate && (
                        <span className="font-mono text-[11px] text-[var(--pw-ink-secondary)]">
                          {new Date(item.dueDate).toISOString().slice(0, 10)}
                        </span>
                      )}

                      {tab === "watching" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleUnwatch(item.id)}
                          className="inline-flex items-center gap-1 rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-2 py-1 text-[11px] text-[var(--pw-ink-secondary)] hover:text-[var(--pw-ink)]"
                        >
                          <EyeOff className="h-3 w-3" />
                          Unwatch
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              <div className="flex items-center justify-between pt-2 text-xs text-[var(--pw-ink-secondary)]">
                <span>
                  Showing {rows.length} of {total} ticket{total === 1 ? "" : "s"}
                </span>
                {hasMore && (
                  <button
                    type="button"
                    onClick={() => void fetchMyWork(rows.length, true)}
                    className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-3 py-1.5 font-medium text-[var(--pw-ink)] hover:bg-[var(--pw-surface-hover)]"
                  >
                    Load more
                  </button>
                )}
              </div>
            </div>
          )}
        </SkeletonRegion>
      )}
    </div>
  );
}
