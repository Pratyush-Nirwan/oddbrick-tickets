"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Inbox,
  RefreshCw,
} from "lucide-react";
import { Surface, Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import { PRIORITY_STYLES } from "@/lib/priority";
import type { BoardFilterState } from "./CommandPalette";
import type { BoardData, ColumnItem, TicketItem } from "./workspace/types";

export interface ListTicketRow {
  id: string;
  boardId: string;
  columnId: string;
  columnName: string;
  columnColor: string;
  columnPosition: number;
  key: string;
  title: string;
  priority: TicketItem["priority"];
  labels: string[];
  assigneeId: string | null;
  assigneeName: string | null;
  assigneeEmail: string | null;
  dueDate: string | null;
  position: number;
  blockedByCount?: number;
  subtaskTotal?: number;
  subtaskCompleted?: number;
  sprintId?: string | null;
  createdAt: string;
  updatedAt: string;
}

type SortKey =
  | "default"
  | "key"
  | "title"
  | "status"
  | "priority"
  | "assignee"
  | "dueDate"
  | "updated";

interface BoardListViewProps {
  boardId: string;
  columns: ColumnItem[];
  members: BoardData["members"];
  boardFilters: BoardFilterState | null;
  canMutateTickets: boolean;
  csrfToken: string;
  refreshTrigger?: number;
  onSelectTicket: (ticketId: string) => void;
  onClearFilters: () => void;
  onTicketMutated?: () => void;
  selectedTicketIds?: string[];
  onToggleSelectTicket?: (ticketId: string, shiftKey: boolean) => void;
}

const PAGE_SIZE = 50;

function formatShortDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toISOString().slice(0, 10);
}

function ListTableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="p-4" data-testid="board-list-skeleton">
      <div className="overflow-hidden rounded-lg border border-[var(--ob-border)]">
        <Surface variant="table-header" className="grid grid-cols-8 gap-3 border-b border-[var(--ob-border)] px-3 py-2.5">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-3 w-16" />
          ))}
        </Surface>
        {Array.from({ length: rows }).map((_, i) => (
          <Surface
            key={i}
            variant={i % 2 === 1 ? "table-stripe" : "table-row"}
            className="grid grid-cols-8 items-center gap-3 border-b border-[var(--ob-border)] px-3 py-3 last:border-b-0"
          >
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="col-span-2 h-3.5 w-4/5" />
            <Skeleton className="h-5 w-20 rounded" />
            <Skeleton className="h-5 w-16 rounded" />
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-4 w-16 rounded" />
            <Skeleton className="h-3.5 w-20" />
          </Surface>
        ))}
      </div>
    </div>
  );
}

class BoardListErrorBoundary extends React.Component<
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
          data-testid="board-list-error"
          className="m-4 flex flex-col items-center justify-center rounded-lg border border-red-500/30 bg-red-500/5 p-8 text-center"
        >
          <AlertCircle className="mb-2 h-6 w-6 text-[var(--ob-urgent)]" />
          <p className="text-sm font-medium text-[var(--ob-ink)]">
            Something went wrong rendering the list view.
          </p>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false });
              this.props.onRetry();
            }}
            className="mt-3 inline-flex items-center gap-1.5 rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-3 py-1.5 text-xs font-medium text-[var(--ob-ink)] hover:bg-[var(--ob-surface-hover)]"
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

export function BoardListView(props: BoardListViewProps) {
  const [retryKey, setRetryKey] = useState(0);
  return (
    <BoardListErrorBoundary onRetry={() => setRetryKey((k) => k + 1)}>
      <BoardListViewInner key={retryKey} {...props} />
    </BoardListErrorBoundary>
  );
}

function BoardListViewInner({
  boardId,
  columns,
  members,
  boardFilters,
  canMutateTickets,
  csrfToken,
  refreshTrigger = 0,
  onSelectTicket,
  onClearFilters,
  onTicketMutated,
  selectedTicketIds = [],
  onToggleSelectTicket,
}: BoardListViewProps) {
  const [rows, setRows] = useState<ListTicketRow[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [sort, setSort] = useState<SortKey>("default");
  const [dir, setDir] = useState<"asc" | "desc">("asc");
  const [isLoading, setIsLoading] = useState(true);
  const [isRevalidating, setIsRevalidating] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const hasLoadedOnce = useRef(false);

  const buildQuery = useCallback(
    (offset: number) => {
      const params = new URLSearchParams();
      params.set("sort", sort);
      params.set("dir", dir);
      params.set("limit", String(PAGE_SIZE));
      params.set("offset", String(offset));
      if (boardFilters?.priority) params.set("priority", boardFilters.priority);
      if (boardFilters?.assignee) params.set("assignee", boardFilters.assignee);
      if (boardFilters?.label) params.set("label", boardFilters.label);
      return params.toString();
    },
    [sort, dir, boardFilters]
  );

  const fetchRows = useCallback(
    async (offset = 0, append = false) => {
      if (append) {
        setLoadingMore(true);
      } else if (hasLoadedOnce.current) {
        setIsRevalidating(true);
      } else {
        setIsLoading(true);
      }
      setErrorMsg(null);

      try {
        const res = await fetch(`/api/boards/${boardId}/tickets?${buildQuery(offset)}`, {
          credentials: "same-origin",
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.message || data.error || "Failed to load tickets");
        }
        hasLoadedOnce.current = true;
        setRows((prev) => (append ? [...prev, ...(data.tickets || [])] : data.tickets || []));
        setTotal(Number(data.total ?? 0));
        setHasMore(Boolean(data.hasMore));
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load tickets");
      } finally {
        setIsLoading(false);
        setIsRevalidating(false);
        setLoadingMore(false);
      }
    },
    [boardId, buildQuery]
  );

  useEffect(() => {
    hasLoadedOnce.current = false;
    setRows([]);
    void fetchRows(0, false);
  }, [boardId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void fetchRows(0, false);
  }, [sort, dir, boardFilters, refreshTrigger, fetchRows]);

  const toggleSort = (key: SortKey) => {
    if (sort === key) {
      setDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSort(key);
      setDir("asc");
    }
  };

  const handleInlineMove = async (ticketId: string, targetColumnId: string) => {
    setMutatingId(ticketId);
    try {
      const res = await fetch(`/api/tickets/${ticketId}/move`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({ targetColumnId, source: "inline" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || "Move failed");
      await fetchRows(0, false);
      onTicketMutated?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Move failed");
    } finally {
      setMutatingId(null);
    }
  };

  const handleInlinePatch = async (
    ticketId: string,
    patch: {
      priority?: TicketItem["priority"];
      assigneeId?: string | null;
      dueDate?: string | null;
    }
  ) => {
    setMutatingId(ticketId);
    try {
      const res = await fetch(`/api/tickets/${ticketId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({ ...patch, source: "inline" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || "Update failed");
      await fetchRows(0, false);
      onTicketMutated?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Update failed");
    } finally {
      setMutatingId(null);
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sort !== key) return <ArrowUpDown className="h-3 w-3 opacity-45" />;
    return dir === "asc" ? (
      <ArrowUp className="h-3 w-3 text-[var(--ob-accent)]" />
    ) : (
      <ArrowDown className="h-3 w-3 text-[var(--ob-accent)]" />
    );
  };

  const ariaSortFor = (key: SortKey): "ascending" | "descending" | "none" => {
    if (sort !== key) return "none";
    return dir === "asc" ? "ascending" : "descending";
  };

  const headers: Array<{ key: SortKey; label: string; sortable: boolean }> = [
    { key: "key", label: "Key", sortable: true },
    { key: "title", label: "Title", sortable: true },
    { key: "status", label: "Status", sortable: true },
    { key: "priority", label: "Priority", sortable: true },
    { key: "assignee", label: "Assignee", sortable: true },
    { key: "default", label: "Labels", sortable: false },
    { key: "dueDate", label: "Due Date", sortable: true },
    { key: "updated", label: "Updated", sortable: true },
  ];

  const hasFilters = Boolean(
    boardFilters?.priority || boardFilters?.assignee || boardFilters?.label
  );

  if (errorMsg && rows.length === 0 && !isLoading) {
    return (
      <div
        data-testid="board-list-error"
        className="m-4 flex flex-col items-center justify-center rounded-lg border border-red-500/30 bg-red-500/5 p-8 text-center"
      >
        <AlertCircle className="mb-2 h-6 w-6 text-[var(--ob-urgent)]" />
        <p className="text-sm font-medium text-[var(--ob-ink)]">{errorMsg}</p>
        <button
          type="button"
          onClick={() => void fetchRows(0, false)}
          className="mt-3 inline-flex items-center gap-1.5 rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-3 py-1.5 text-xs font-medium text-[var(--ob-ink)] hover:bg-[var(--ob-surface-hover)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto p-4" data-testid="board-list-view">
      <SkeletonRegion
        isLoading={isLoading}
        isRevalidating={isRevalidating}
        hasData={hasLoadedOnce.current || !isLoading}
        loadingLabel="Loading board list"
        readyLabel="Board list loaded"
        skeleton={<ListTableSkeleton rows={8} />}
        testId="board-list-region"
      >
        {rows.length === 0 ? (
          <div
            data-testid="board-list-empty"
            className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--ob-border)] bg-[var(--ob-surface)] p-10 text-center"
          >
            <Inbox className="mb-2 h-7 w-7 text-[var(--ob-ink-tertiary)]" />
            <p className="text-sm font-medium text-[var(--ob-ink)]">
              {hasFilters ? "No tickets match the active filters." : "No tickets on this board yet."}
            </p>
            <p className="mt-1 text-xs text-[var(--ob-ink-secondary)]">
              {hasFilters
                ? "Clear or adjust your filters to see all tickets."
                : "Create a ticket to start tracking work."}
            </p>
            {hasFilters && (
              <button
                type="button"
                onClick={onClearFilters}
                className="mt-3 rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-3 py-1.5 text-xs font-medium text-[var(--ob-ink)] hover:bg-[var(--ob-surface-hover)]"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {errorMsg && (
              <div className="flex items-center justify-between rounded border border-red-500/30 bg-red-500/5 px-3 py-2 text-xs text-[var(--ob-urgent)]">
                <span>{errorMsg}</span>
                <button
                  type="button"
                  onClick={() => void fetchRows(0, false)}
                  className="font-medium underline"
                >
                  Retry
                </button>
              </div>
            )}

            <div className="overflow-x-auto rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)]">
              <table
                aria-label="Board tickets list"
                className="w-full min-w-[820px] border-collapse text-left text-xs"
              >
                <thead className="border-b border-[var(--ob-border)] bg-[var(--ob-surface-muted)] text-[11px] font-semibold uppercase tracking-wide text-[var(--ob-ink-secondary)]">
                  <tr>
                    {onToggleSelectTicket && (
                      <th scope="col" className="w-8 px-3 py-2.5">
                        <span className="sr-only">Select</span>
                      </th>
                    )}
                    {headers.map((h) => (
                      <th
                        key={h.label}
                        scope="col"
                        aria-sort={h.sortable ? ariaSortFor(h.key) : undefined}
                        className="px-3 py-2.5 whitespace-nowrap"
                      >
                        {h.sortable ? (
                          <button
                            type="button"
                            data-testid={`list-sort-${h.key}`}
                            onClick={() => toggleSort(h.key)}
                            className="inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-[var(--ob-ink)] focus:outline-none focus:ring-1 focus:ring-[var(--ob-accent)]"
                          >
                            <span>{h.label}</span>
                            {renderSortIcon(h.key)}
                          </button>
                        ) : (
                          <span>{h.label}</span>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ob-border)]">
                  {rows.map((t) => {
                    const pStyle = PRIORITY_STYLES[t.priority] || PRIORITY_STYLES.none;
                    const rowBusy = mutatingId === t.id;
                    return (
                      <tr
                        key={t.id}
                        data-testid={`list-row-${t.key}`}
                        className={`hover:bg-[var(--ob-surface-hover)] transition-colors ${
                          rowBusy ? "opacity-60" : ""
                        } ${selectedTicketIds.includes(t.id) ? "bg-[var(--ob-accent-soft)]/25" : ""}`}
                      >
                        {onToggleSelectTicket && (
                          <td className="w-8 px-3 py-2">
                            <input
                              type="checkbox"
                              checked={selectedTicketIds.includes(t.id)}
                              onChange={(e) =>
                                onToggleSelectTicket(
                                  t.id,
                                  (e.nativeEvent as MouseEvent).shiftKey ?? false
                                )
                              }
                              aria-label={`Select ${t.key}`}
                            />
                          </td>
                        )}
                        <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onSelectTicket(t.id)}
                            className="font-semibold text-[var(--ob-accent)] hover:underline"
                          >
                            {t.key}
                          </button>
                        </td>

                        <td className="px-3 py-2 max-w-[320px]">
                          <div className="flex items-center gap-2 min-w-0">
                            <button
                              type="button"
                              onClick={() => onSelectTicket(t.id)}
                              className="truncate text-left font-medium text-[var(--ob-ink)] hover:underline"
                              title={t.title}
                            >
                              {t.title}
                            </button>
                            {(t.blockedByCount ?? 0) > 0 && (
                              <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                Blocked
                              </span>
                            )}
                            {(t.subtaskTotal ?? 0) > 0 && (
                              <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--ob-ink-muted)]">
                                {t.subtaskCompleted ?? 0}/{t.subtaskTotal}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-3 py-2 whitespace-nowrap">
                          {canMutateTickets ? (
                            <select
                              aria-label={`Status for ${t.key}`}
                              data-testid={`list-status-${t.key}`}
                              value={t.columnId}
                              disabled={rowBusy}
                              onChange={(e) => void handleInlineMove(t.id, e.target.value)}
                              className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2 py-1 text-xs text-[var(--ob-ink)]"
                            >
                              {columns.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded bg-[var(--ob-surface-muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--ob-ink)]">
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: t.columnColor }}
                              />
                              {t.columnName}
                            </span>
                          )}
                        </td>

                        <td className="px-3 py-2 whitespace-nowrap">
                          {canMutateTickets ? (
                            <select
                              aria-label={`Priority for ${t.key}`}
                              data-testid={`list-priority-${t.key}`}
                              value={t.priority}
                              disabled={rowBusy}
                              onChange={(e) =>
                                void handleInlinePatch(t.id, {
                                  priority: e.target.value as TicketItem["priority"],
                                })
                              }
                              className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2 py-1 text-xs text-[var(--ob-ink)]"
                            >
                              <option value="urgent">Urgent</option>
                              <option value="high">High</option>
                              <option value="medium">Medium</option>
                              <option value="low">Low</option>
                              <option value="none">None</option>
                            </select>
                          ) : (
                            <span
                              className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium ${pStyle.badgeClass}`}
                            >
                              {pStyle.label}
                            </span>
                          )}
                        </td>

                        <td className="px-3 py-2 whitespace-nowrap">
                          {canMutateTickets ? (
                            <select
                              aria-label={`Assignee for ${t.key}`}
                              data-testid={`list-assignee-${t.key}`}
                              value={t.assigneeId || ""}
                              disabled={rowBusy}
                              onChange={(e) =>
                                void handleInlinePatch(t.id, {
                                  assigneeId: e.target.value || null,
                                })
                              }
                              className="max-w-[150px] rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2 py-1 text-xs text-[var(--ob-ink)]"
                            >
                              <option value="">Unassigned</option>
                              {members.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-[var(--ob-ink-secondary)]">
                              {t.assigneeName || "Unassigned"}
                            </span>
                          )}
                        </td>

                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1 max-w-[160px]">
                            {(t.labels || []).slice(0, 3).map((lbl) => (
                              <span
                                key={lbl}
                                className="rounded bg-[var(--ob-surface-muted)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ob-ink-secondary)]"
                              >
                                {lbl}
                              </span>
                            ))}
                            {(t.labels || []).length > 3 && (
                              <span className="text-[10px] text-[var(--ob-ink-tertiary)]">
                                +{t.labels.length - 3}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px]">
                          {canMutateTickets ? (
                            <input
                              type="date"
                              aria-label={`Due date for ${t.key}`}
                              data-testid={`list-due-${t.key}`}
                              value={t.dueDate ? formatShortDate(t.dueDate) : ""}
                              disabled={rowBusy}
                              onChange={(e) =>
                                void handleInlinePatch(t.id, {
                                  dueDate: e.target.value || null,
                                })
                              }
                              className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-1.5 py-0.5 text-[11px] text-[var(--ob-ink)]"
                            />
                          ) : (
                            <span className="text-[var(--ob-ink-secondary)]">
                              {formatShortDate(t.dueDate)}
                            </span>
                          )}
                        </td>

                        <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] text-[var(--ob-ink-tertiary)]">
                          {formatShortDate(t.updatedAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {loadingMore && (
              <div className="space-y-1">
                {Array.from({ length: 3 }).map((_, idx) => (
                  <Surface
                    key={idx}
                    variant="table-row"
                    className="grid grid-cols-8 gap-3 rounded border border-[var(--ob-border)] px-3 py-2.5"
                  >
                    <Skeleton className="h-3.5 w-14" />
                    <Skeleton className="col-span-2 h-3.5 w-3/4" />
                    <Skeleton className="h-4 w-20" />
                    <Skeleton className="h-4 w-16" />
                    <Skeleton className="h-3.5 w-20" />
                    <Skeleton className="h-3.5 w-14" />
                    <Skeleton className="h-3.5 w-16" />
                  </Surface>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between text-xs text-[var(--ob-ink-secondary)]">
              <span>
                Showing {rows.length} of {total} ticket{total === 1 ? "" : "s"}
              </span>
              {hasMore && (
                <button
                  type="button"
                  data-testid="list-load-more"
                  disabled={loadingMore}
                  onClick={() => void fetchRows(rows.length, true)}
                  className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-3 py-1.5 font-medium text-[var(--ob-ink)] hover:bg-[var(--ob-surface-hover)] disabled:opacity-50"
                >
                  Load more
                </button>
              )}
            </div>
          </div>
        )}
      </SkeletonRegion>
    </div>
  );
}
