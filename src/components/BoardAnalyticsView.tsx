"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Award,
  BarChart3,
  Info,
  RefreshCw,
  Table as TableIcon,
} from "lucide-react";
import { Surface, Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import {
  formatDurationHours,
  type AnalyticsRange,
  type ColumnCategory,
} from "@/lib/analytics/definitions";

type AnalyticsScope = "mine" | "team" | "all";

interface BoardAnalyticsPayload {
  boardId: string;
  range: AnalyticsRange;
  scope: AnalyticsScope;
  availableScopes: AnalyticsScope[];
  timezone: string;
  timezoneFallback: boolean;
  generatedAt: string;
  definitions: {
    leadTime: string;
    cycleTime: string;
    throughput: string;
    timeInColumn: string;
    wip: string;
  };
  kpis: {
    completedCount: number;
    reopenCount: number;
    incompleteHistoryCount: number;
    leadTime: { avgHours: number | null; medianHours: number | null; count: number };
    cycleTime: { avgHours: number | null; medianHours: number | null; count: number };
    totalWip: number;
    overLimitColumns: number;
  };
  throughput: Array<{ weekStart: string; count: number }>;
  timeInColumn: Array<{
    columnId: string;
    name: string;
    category: ColumnCategory | null;
    isDeleted: boolean;
    avgHours: number;
    medianHours: number;
    ticketCount: number;
    hasOpenIntervals: boolean;
  }>;
  wip: Array<{
    columnId: string;
    name: string;
    category: ColumnCategory;
    color: string;
    count: number;
    wipLimit: number | null;
    overLimit: boolean;
  }>;
  memberPerformance: Array<{
    userId: string | null;
    name: string;
    completedCount: number;
    activeWipCount: number;
    medianCycleTimeHours: number | null;
    medianLeadTimeHours: number | null;
    reopenCount: number;
  }>;
}

function AnalyticsSkeleton() {
  return (
    <div className="space-y-5 p-4" data-testid="board-analytics-skeleton">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Surface
            key={i}
            variant="card"
            className="rounded-lg border border-[var(--ob-border)] p-4 space-y-2"
          >
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-7 w-20" />
            <Skeleton className="h-3 w-32" />
          </Surface>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {Array.from({ length: 2 }).map((_, i) => (
          <Surface
            key={i}
            variant="card"
            className="rounded-lg border border-[var(--ob-border)] p-4 space-y-3"
          >
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-44 w-full" />
          </Surface>
        ))}
      </div>
    </div>
  );
}

class BoardAnalyticsErrorBoundary extends React.Component<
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
          data-testid="board-analytics-error"
          className="m-4 flex flex-col items-center justify-center rounded-lg border border-red-500/30 bg-red-500/5 p-8 text-center"
        >
          <AlertCircle className="mb-2 h-6 w-6 text-[var(--ob-urgent)]" />
          <p className="text-sm font-medium text-[var(--ob-ink)]">
            Something went wrong rendering analytics.
          </p>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false });
              this.props.onRetry();
            }}
            className="mt-3 inline-flex items-center gap-1.5 rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-3 py-1.5 text-xs font-medium text-[var(--ob-ink)]"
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

function DefinitionPopover({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative inline-block">
      <button
        type="button"
        aria-label={`Definition of ${title}`}
        onClick={() => setOpen((p) => !p)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className="rounded p-0.5 text-[var(--ob-ink-tertiary)] hover:text-[var(--ob-ink)]"
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div
          role="tooltip"
          className="absolute right-0 top-6 z-30 w-64 rounded-md border border-[var(--ob-border)] bg-[var(--ob-surface)] p-2.5 text-[11px] leading-relaxed text-[var(--ob-ink-secondary)] shadow-lg"
        >
          <div className="mb-1 font-semibold text-[var(--ob-ink)]">{title}</div>
          {text}
        </div>
      )}
    </div>
  );
}

export function BoardAnalyticsView({
  boardId,
  refreshTrigger = 0,
}: {
  boardId: string;
  refreshTrigger?: number;
}) {
  const [retryKey, setRetryKey] = useState(0);
  return (
    <BoardAnalyticsErrorBoundary onRetry={() => setRetryKey((k) => k + 1)}>
      <BoardAnalyticsViewInner key={retryKey} boardId={boardId} refreshTrigger={refreshTrigger} />
    </BoardAnalyticsErrorBoundary>
  );
}

function BoardAnalyticsViewInner({
  boardId,
  refreshTrigger,
}: {
  boardId: string;
  refreshTrigger: number;
}) {
  const [range, setRange] = useState<AnalyticsRange>("30d");
  const [requestedScope, setRequestedScope] = useState<AnalyticsScope | null>(null);
  const [data, setData] = useState<BoardAnalyticsPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRevalidating, setIsRevalidating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [throughputTable, setThroughputTable] = useState(false);
  const [dwellTable, setDwellTable] = useState(false);
  const [wipTable, setWipTable] = useState(false);
  const [memberTable, setMemberTable] = useState(false);
  const hasLoadedOnce = useRef(false);

  const fetchAnalytics = useCallback(async () => {
    if (hasLoadedOnce.current) setIsRevalidating(true);
    else setIsLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams({ range });
      if (requestedScope) qs.set("scope", requestedScope);
      const res = await fetch(`/api/boards/${boardId}/analytics?${qs.toString()}`, {
        credentials: "same-origin",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.message || json.error || "Failed to load analytics");
      }
      hasLoadedOnce.current = true;
      setData(json);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load analytics");
    } finally {
      setIsLoading(false);
      setIsRevalidating(false);
    }
  }, [boardId, range, requestedScope]);

  useEffect(() => {
    hasLoadedOnce.current = false;
    setData(null);
    setRequestedScope(null);
  }, [boardId]);

  useEffect(() => {
    void fetchAnalytics();
  }, [fetchAnalytics, refreshTrigger]);

  if (errorMsg && !data && !isLoading) {
    return (
      <div
        data-testid="board-analytics-error"
        className="m-4 flex flex-col items-center justify-center rounded-lg border border-red-500/30 bg-red-500/5 p-8 text-center"
      >
        <AlertCircle className="mb-2 h-6 w-6 text-[var(--ob-urgent)]" />
        <p className="text-sm font-medium text-[var(--ob-ink)]">{errorMsg}</p>
        <button
          type="button"
          onClick={() => void fetchAnalytics()}
          className="mt-3 inline-flex items-center gap-1.5 rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-3 py-1.5 text-xs font-medium text-[var(--ob-ink)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto p-4 space-y-5" data-testid="board-analytics-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[var(--ob-ink)]">
            Cycle Time &amp; WIP Metrics
          </h2>
          {data && (
            <p className="text-[11px] text-[var(--ob-ink-secondary)]">
              Scope:{" "}
              <span data-testid="analytics-scope-label" className="font-medium text-[var(--ob-ink)]">
                {data.scope === "all"
                  ? "All"
                  : data.scope === "team"
                    ? "Team"
                    : "My Tickets"}
              </span>{" "}
              · Timezone: <span className="font-mono">{data.timezone}</span>
              {data.timezoneFallback ? " (fallback to UTC)" : ""}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data && data.availableScopes.length > 1 && (
            <div
              role="group"
              aria-label="Analytics scope"
              className="flex items-center rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] p-0.5"
            >
              {data.availableScopes.map((s) => (
                <button
                  key={s}
                  type="button"
                  data-testid={`analytics-scope-${s}`}
                  onClick={() => setRequestedScope(s)}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition ${data.scope === s
                      ? "bg-[var(--ob-accent)] text-white"
                      : "text-[var(--ob-ink-secondary)] hover:text-[var(--ob-ink)]"
                    }`}
                >
                  {s === "all" ? "All" : s === "team" ? "Team" : "My Tickets"}
                </button>
              ))}
            </div>
          )}

          <div
            role="group"
            aria-label="Analytics time range"
            className="flex items-center rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] p-0.5"
          >
            {(["7d", "30d", "90d"] as AnalyticsRange[]).map((r) => (
              <button
                key={r}
                type="button"
                data-testid={`analytics-range-${r}`}
                onClick={() => setRange(r)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition ${range === r
                  ? "bg-[var(--ob-accent)] text-white"
                  : "text-[var(--ob-ink-secondary)] hover:text-[var(--ob-ink)]"
                  }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>

      <SkeletonRegion
        isLoading={isLoading}
        isRevalidating={isRevalidating}
        hasData={Boolean(data)}
        loadingLabel="Loading board analytics"
        readyLabel="Board analytics loaded"
        skeleton={<AnalyticsSkeleton />}
        testId="board-analytics-region"
      >
        {data && (
          <div className="space-y-5">
            {data.kpis.incompleteHistoryCount > 0 && (
              <div
                data-testid="analytics-incomplete-history-banner"
                className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-[var(--ob-ink)]"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
                <span>
                  {data.kpis.incompleteHistoryCount} ticket
                  {data.kpis.incompleteHistoryCount === 1 ? "" : "s"} had incomplete activity
                  history and {data.kpis.incompleteHistoryCount === 1 ? "was" : "were"} excluded
                  from time metrics.
                </span>
              </div>
            )}

            {/* KPI Cards */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4">
                <div className="flex items-center justify-between text-xs text-[var(--ob-ink-secondary)]">
                  <span>Cycle Time (Median)</span>
                  <DefinitionPopover title="Cycle Time" text={data.definitions.cycleTime} />
                </div>
                <div
                  data-testid="kpi-cycle-time"
                  className="mt-1.5 text-xl font-semibold text-[var(--ob-ink)] tabular-nums"
                >
                  {formatDurationHours(data.kpis.cycleTime.medianHours)}
                </div>
                <div className="mt-1 text-[11px] text-[var(--ob-ink-tertiary)]">
                  Avg: {formatDurationHours(data.kpis.cycleTime.avgHours)} ·{" "}
                  {data.kpis.cycleTime.count} ticket
                  {data.kpis.cycleTime.count === 1 ? "" : "s"}
                </div>
              </div>

              <div className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4">
                <div className="flex items-center justify-between text-xs text-[var(--ob-ink-secondary)]">
                  <span>Lead Time (Median)</span>
                  <DefinitionPopover title="Lead Time" text={data.definitions.leadTime} />
                </div>
                <div
                  data-testid="kpi-lead-time"
                  className="mt-1.5 text-xl font-semibold text-[var(--ob-ink)] tabular-nums"
                >
                  {formatDurationHours(data.kpis.leadTime.medianHours)}
                </div>
                <div className="mt-1 text-[11px] text-[var(--ob-ink-tertiary)]">
                  Avg: {formatDurationHours(data.kpis.leadTime.avgHours)} ·{" "}
                  {data.kpis.leadTime.count} completed
                </div>
              </div>

              <div className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4">
                <div className="flex items-center justify-between text-xs text-[var(--ob-ink-secondary)]">
                  <span>Throughput ({data.range})</span>
                  <DefinitionPopover title="Throughput" text={data.definitions.throughput} />
                </div>
                <div
                  data-testid="kpi-throughput"
                  className="mt-1.5 text-xl font-semibold text-[var(--ob-ink)] tabular-nums"
                >
                  {data.kpis.completedCount}
                </div>
                <div className="mt-1 text-[11px] text-[var(--ob-ink-tertiary)]">
                  Reopened in range: {data.kpis.reopenCount}
                </div>
              </div>

              <div className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4">
                <div className="flex items-center justify-between text-xs text-[var(--ob-ink-secondary)]">
                  <span>Current WIP</span>
                  <DefinitionPopover title="WIP" text={data.definitions.wip} />
                </div>
                <div
                  data-testid="kpi-wip"
                  className="mt-1.5 text-xl font-semibold text-[var(--ob-ink)] tabular-nums"
                >
                  {data.kpis.totalWip}
                </div>
                <div className="mt-1 text-[11px] text-[var(--ob-ink-tertiary)]">
                  {data.kpis.overLimitColumns > 0 ? (
                    <span className="inline-flex items-center gap-1 font-medium text-[var(--ob-urgent)]">
                      <AlertTriangle className="h-3 w-3" />
                      {data.kpis.overLimitColumns} column
                      {data.kpis.overLimitColumns === 1 ? "" : "s"} over limit
                    </span>
                  ) : (
                    "All columns within limit"
                  )}
                </div>
              </div>
            </div>

            {/* Charts */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* Weekly Throughput */}
              <section className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-xs font-semibold text-[var(--ob-ink)]">
                      Weekly Throughput
                    </h3>
                    <DefinitionPopover title="Throughput" text={data.definitions.throughput} />
                  </div>
                  <button
                    type="button"
                    data-testid="toggle-throughput-table"
                    onClick={() => setThroughputTable((p) => !p)}
                    className="inline-flex items-center gap-1 rounded border border-[var(--ob-border)] px-2 py-1 text-[11px] text-[var(--ob-ink-secondary)] hover:text-[var(--ob-ink)]"
                  >
                    {throughputTable ? (
                      <>
                        <BarChart3 className="h-3 w-3" /> Chart
                      </>
                    ) : (
                      <>
                        <TableIcon className="h-3 w-3" /> View as table
                      </>
                    )}
                  </button>
                </div>

                {throughputTable ? (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[var(--ob-border)] text-[11px] text-[var(--ob-ink-secondary)]">
                      <tr>
                        <th className="py-1.5">Week Starting (Mon)</th>
                        <th className="py-1.5 text-right">Completed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ob-border)]">
                      {data.throughput.map((w) => (
                        <tr key={w.weekStart}>
                          <td className="py-1.5 font-mono text-[11px]">{w.weekStart}</td>
                          <td className="py-1.5 text-right font-mono">{w.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <ThroughputSvgChart
                    items={data.throughput}
                    range={data.range}
                    onSelect90d={() => setRange("90d")}
                  />
                )}
              </section>

              {/* WIP by Column */}
              <section className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-xs font-semibold text-[var(--ob-ink)]">
                      WIP by Column
                    </h3>
                    <DefinitionPopover title="WIP" text={data.definitions.wip} />
                  </div>
                  <button
                    type="button"
                    data-testid="toggle-wip-table"
                    onClick={() => setWipTable((p) => !p)}
                    className="inline-flex items-center gap-1 rounded border border-[var(--ob-border)] px-2 py-1 text-[11px] text-[var(--ob-ink-secondary)] hover:text-[var(--ob-ink)]"
                  >
                    {wipTable ? (
                      <>
                        <BarChart3 className="h-3 w-3" /> Chart
                      </>
                    ) : (
                      <>
                        <TableIcon className="h-3 w-3" /> View as table
                      </>
                    )}
                  </button>
                </div>

                {wipTable ? (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[var(--ob-border)] text-[11px] text-[var(--ob-ink-secondary)]">
                      <tr>
                        <th className="py-1.5">Column</th>
                        <th className="py-1.5 text-right">Count</th>
                        <th className="py-1.5 text-right">Limit</th>
                        <th className="py-1.5 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ob-border)]">
                      {data.wip.map((c) => (
                        <tr key={c.columnId}>
                          <td className="py-1.5 font-medium">{c.name}</td>
                          <td className="py-1.5 text-right font-mono">{c.count}</td>
                          <td className="py-1.5 text-right font-mono">
                            {c.wipLimit ?? "—"}
                          </td>
                          <td className="py-1.5 text-right">
                            {c.overLimit ? (
                              <span className="inline-flex items-center gap-1 text-[var(--ob-urgent)] font-medium">
                                <AlertTriangle className="h-3 w-3" /> Over limit
                              </span>
                            ) : (
                              "OK"
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="space-y-2.5">
                    {(() => {
                      const boardMaxWip = Math.max(
                        1,
                        ...data.wip.map((item) => Math.max(item.count, item.wipLimit ?? 0))
                      );
                      return data.wip.map((c) => {
                        const denom = c.wipLimit !== null ? Math.max(c.wipLimit, c.count, 1) : boardMaxWip;
                        const pct = c.count === 0 ? 0 : Math.min(100, Math.round((c.count / denom) * 100));
                        return (
                          <div key={c.columnId} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-[var(--ob-ink)]">
                                {c.name}
                              </span>
                              <span className="flex items-center gap-1.5 font-mono text-[11px]">
                                {c.overLimit && (
                                  <span className="inline-flex items-center gap-1 rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ob-urgent)]">
                                    <AlertTriangle className="h-3 w-3" />
                                    Over limit
                                  </span>
                                )}
                                <span>
                                  {c.wipLimit !== null ? `${c.count}/${c.wipLimit}` : c.count}
                                </span>
                              </span>
                            </div>
                            <div
                              role="img"
                              aria-label={`${c.name}: ${c.count} tickets${c.wipLimit !== null ? ` of ${c.wipLimit} limit` : ""
                                }${c.overLimit ? ", over limit" : ""}`}
                              className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--ob-surface-muted)]"
                            >
                              {pct > 0 && (
                                <div
                                  className="h-full rounded-full transition-all duration-300"
                                  style={{
                                    width: `${pct}%`,
                                    backgroundColor: c.overLimit
                                      ? "var(--ob-urgent)"
                                      : c.color || "var(--ob-accent)",
                                  }}
                                />
                              )}
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                )}
              </section>
            </div>

            {/* Time in Column */}
            <section className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <h3 className="text-xs font-semibold text-[var(--ob-ink)]">
                    Time in Column
                  </h3>
                  <DefinitionPopover
                    title="Time in Column"
                    text={data.definitions.timeInColumn}
                  />
                </div>
                <button
                  type="button"
                  data-testid="toggle-dwell-table"
                  onClick={() => setDwellTable((p) => !p)}
                  className="inline-flex items-center gap-1 rounded border border-[var(--ob-border)] px-2 py-1 text-[11px] text-[var(--ob-ink-secondary)] hover:text-[var(--ob-ink)]"
                >
                  {dwellTable ? (
                    <>
                      <BarChart3 className="h-3 w-3" /> Chart
                    </>
                  ) : (
                    <>
                      <TableIcon className="h-3 w-3" /> View as table
                    </>
                  )}
                </button>
              </div>

              {dwellTable ? (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--ob-border)] text-[11px] text-[var(--ob-ink-secondary)]">
                    <tr>
                      <th className="py-1.5">Column</th>
                      <th className="py-1.5 text-right">Avg</th>
                      <th className="py-1.5 text-right">Median</th>
                      <th className="py-1.5 text-right">Tickets</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ob-border)]">
                    {data.timeInColumn.map((col) => (
                      <tr key={col.columnId}>
                        <td className="py-1.5 font-medium">
                          {col.name}
                          {col.hasOpenIntervals && (
                            <span className="ml-1.5 text-[10px] text-[var(--ob-ink-tertiary)]">
                              (includes open)
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 text-right font-mono">
                          {formatDurationHours(col.avgHours)}
                        </td>
                        <td className="py-1.5 text-right font-mono">
                          {formatDurationHours(col.medianHours)}
                        </td>
                        <td className="py-1.5 text-right font-mono">{col.ticketCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <TimeInColumnSvgChart items={data.timeInColumn} />
              )}
            </section>

            {/* Person-wise Performance Breakdown (Team / All scopes only) */}
            {(data.scope === "team" || data.scope === "all") &&
              data.memberPerformance.length > 0 && (
                <section
                  data-testid="analytics-member-performance"
                  className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-[var(--ob-ink)]">
                        Person-wise Performance ({data.range})
                      </h3>
                      <p className="text-[11px] text-[var(--ob-ink-tertiary)]">
                        Ranked by completed tickets &amp; fastest cycle time
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="toggle-member-table"
                      onClick={() => setMemberTable((p) => !p)}
                      className="inline-flex items-center gap-1 rounded border border-[var(--ob-border)] px-2 py-1 text-[11px] text-[var(--ob-ink-secondary)] hover:text-[var(--ob-ink)]"
                    >
                      {memberTable ? (
                        <>
                          <BarChart3 className="h-3 w-3" /> Chart
                        </>
                      ) : (
                        <>
                          <TableIcon className="h-3 w-3" /> View as table
                        </>
                      )}
                    </button>
                  </div>

                  {(() => {
                    const rankedMembers = data.memberPerformance.filter((m) => m.userId !== null);
                    const unassignedMember = data.memberPerformance.find((m) => m.userId === null);
                    const topUserId = rankedMembers.find(
                      (m) => m.completedCount > 0
                    )?.userId;
                    const hasCompleted = rankedMembers.some((m) => m.completedCount > 0);
                    const maxDone = Math.max(
                      1,
                      ...rankedMembers.map((m) => m.completedCount)
                    );
                    const maxWip = Math.max(
                      1,
                      ...rankedMembers.map((m) => m.activeWipCount)
                    );

                    if (memberTable) {
                      return (
                        <div className="overflow-x-auto">
                          <table className="w-full min-w-[560px] text-left text-xs">
                            <thead className="border-b border-[var(--ob-border)] text-[11px] text-[var(--ob-ink-secondary)]">
                              <tr>
                                <th className="py-2 pr-3">Person</th>
                                <th className="py-2 px-3 text-right">Completed</th>
                                <th className="py-2 px-3 text-right">Cycle Time (Med)</th>
                                <th className="py-2 px-3 text-right">Lead Time (Med)</th>
                                <th className="py-2 px-3 text-right">Active WIP</th>
                                <th className="py-2 pl-3 text-right">Reopened</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--ob-border)]">
                              {data.memberPerformance.map((m) => {
                                const isTop = m.userId !== null && m.userId === topUserId;
                                return (
                                  <tr key={m.userId || "__unassigned"}>
                                    <td className="py-2 pr-3">
                                      <div className="flex items-center gap-2">
                                        <span className="font-medium text-[var(--ob-ink)]">
                                          {m.name}
                                        </span>
                                        {isTop && (
                                          <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                            <Award className="h-3 w-3" />
                                            Top Performer
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono font-semibold">
                                      {m.completedCount}
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono">
                                      {formatDurationHours(m.medianCycleTimeHours)}
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono">
                                      {formatDurationHours(m.medianLeadTimeHours)}
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono">
                                      {m.activeWipCount}
                                    </td>
                                    <td className="py-2 pl-3 text-right font-mono">
                                      {m.reopenCount}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      );
                    }

                    const totalDone = rankedMembers.reduce(
                      (s, m) => s + m.completedCount,
                      0
                    );
                    const totalActiveWip = rankedMembers.reduce(
                      (s, m) => s + m.activeWipCount,
                      0
                    );

                    return (
                      <div className="space-y-3">
                        {unassignedMember && (unassignedMember.completedCount > 0 || unassignedMember.activeWipCount > 0) && (
                          <div className="flex flex-wrap items-center gap-3 rounded-md border border-dashed border-[var(--ob-border)] bg-[var(--ob-bg)] px-3 py-2 text-xs text-[var(--ob-ink-secondary)]">
                            <span className="font-medium text-[var(--ob-ink)]">Unassigned tickets:</span>
                            <span className="font-mono">{unassignedMember.completedCount} done</span>
                            <span className="font-mono">{unassignedMember.activeWipCount} wip</span>
                          </div>
                        )}
                        {!hasCompleted && (
                          <p className="text-[11px] text-[var(--ob-ink-tertiary)]">
                            No completed tickets in the last {data.range} — rings show share of active WIP (try{" "}
                            <button
                              type="button"
                              onClick={() => setRange("90d")}
                              className="font-medium text-[var(--ob-accent)] hover:underline"
                            >
                              90d
                            </button>{" "}
                            for older completions).
                          </p>
                        )}
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          {rankedMembers.map((m, idx) => {
                            const isTop = m.userId !== null && m.userId === topUserId;
                            const value = hasCompleted ? m.completedCount : m.activeWipCount;
                            const total = hasCompleted ? Math.max(1, totalDone) : Math.max(1, totalActiveWip);
                            const pct = value === 0 ? 0 : Math.min(100, Math.round((value / total) * 100));
                            const radius = 19;
                            const circumference = 2 * Math.PI * radius;
                            const dashOffset = circumference - (pct / 100) * circumference;

                            return (
                              <div
                                key={m.userId || "__unassigned"}
                                className={`flex items-center gap-3.5 rounded-lg border p-3.5 transition ${
                                  isTop
                                    ? "border-emerald-500/40 bg-emerald-500/5"
                                    : "border-[var(--ob-border)] bg-[var(--ob-bg)]"
                                }`}
                              >
                                <div className="relative flex h-12 w-12 shrink-0 items-center justify-center">
                                  <svg
                                    role="img"
                                    aria-label={`${m.name}: ${value} ${
                                      hasCompleted ? "completed" : "active WIP"
                                    } (${pct}%)`}
                                    viewBox="0 0 48 48"
                                    className="h-12 w-12 -rotate-90"
                                  >
                                    <circle
                                      cx="24"
                                      cy="24"
                                      r={radius}
                                      fill="none"
                                      stroke="var(--ob-surface-muted)"
                                      strokeWidth="4.5"
                                    />
                                    {pct > 0 && (
                                      <circle
                                        cx="24"
                                        cy="24"
                                        r={radius}
                                        fill="none"
                                        stroke={isTop ? "#10B981" : "var(--ob-accent)"}
                                        strokeWidth="4.5"
                                        strokeLinecap="round"
                                        strokeDasharray={circumference}
                                        strokeDashoffset={dashOffset}
                                      />
                                    )}
                                  </svg>
                                  <span className="absolute font-mono text-xs font-semibold text-[var(--ob-ink)] tabular-nums">
                                    {value}
                                  </span>
                                </div>

                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-mono text-[10px] font-semibold text-[var(--ob-ink-tertiary)]">
                                      #{idx + 1}
                                    </span>
                                    <span className="truncate text-xs font-semibold text-[var(--ob-ink)]">
                                      {m.name}
                                    </span>
                                    {isTop && (
                                      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                        <Award className="h-2.5 w-2.5" />
                                        Top
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] text-[var(--ob-ink-secondary)]">
                                    <span>{m.completedCount} done</span>
                                    <span>cyc {formatDurationHours(m.medianCycleTimeHours)}</span>
                                    <span>{m.activeWipCount} wip</span>
                                    {m.reopenCount > 0 && (
                                      <span className="text-[var(--ob-urgent)]">
                                        {m.reopenCount} reopened
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </section>
              )}
          </div>
        )}
      </SkeletonRegion>
    </div>
  );
}

function ThroughputSvgChart({
  items,
  range,
  onSelect90d,
}: {
  items: Array<{ weekStart: string; count: number }>;
  range: AnalyticsRange;
  onSelect90d: () => void;
}) {
  if (items.length === 0) {
    return (
      <p className="py-8 text-center text-xs text-[var(--ob-ink-secondary)]">
        No weeks in selected range.
      </p>
    );
  }
  const hasAny = items.some((i) => i.count > 0);
  const max = Math.max(1, ...items.map((i) => i.count));
  const width = 440;
  const height = 168;
  const padLeft = 28;
  const padRight = 10;
  const padTop = 18;
  const padBottom = 26;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const slotW = chartW / items.length;
  const barW = Math.min(44, Math.max(12, Math.floor(slotW * 0.6)));
  const ticks = [0, max];

  return (
    <div className="space-y-1.5">
      {!hasAny && (
        <p className="text-[11px] text-[var(--ob-ink-tertiary)]">
          No tickets completed in the last {range}
          {range !== "90d" && (
            <>
              {" "}
              (try{" "}
              <button
                type="button"
                onClick={onSelect90d}
                className="font-medium text-[var(--ob-accent)] hover:underline"
              >
                90d
              </button>{" "}
              for older completions)
            </>
          )}
          .
        </p>
      )}
      <svg
        role="img"
        aria-label="Weekly throughput bar chart"
        viewBox={`0 0 ${width} ${height}`}
        className="h-44 w-full"
      >
        {ticks.map((t) => {
          const y = padTop + chartH - (t / max) * chartH;
          return (
            <g key={t}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="var(--ob-border)"
                strokeDasharray={t === 0 ? undefined : "3 3"}
              />
              <text
                x={padLeft - 6}
                y={y + 3}
                textAnchor="end"
                fontSize="9"
                fontFamily="monospace"
                fill="var(--ob-ink-tertiary)"
              >
                {t}
              </text>
            </g>
          );
        })}

        {items.map((item, idx) => {
          const cx = padLeft + idx * slotW + slotW / 2;
          const x = cx - barW / 2;
          const h = item.count === 0 ? 0 : Math.max(4, Math.round((item.count / max) * chartH));
          const y = padTop + chartH - h;
          return (
            <g key={item.weekStart}>
              <title>{`${item.weekStart}: ${item.count} completed`}</title>
              {h > 0 && (
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={h}
                  rx={3}
                  fill="var(--ob-accent)"
                  opacity={0.9}
                />
              )}
              <text
                x={cx}
                y={h > 0 ? y - 4 : padTop + chartH - 5}
                textAnchor="middle"
                fontSize="9"
                fontFamily="monospace"
                fill={item.count === 0 ? "var(--ob-ink-tertiary)" : "var(--ob-ink-secondary)"}
              >
                {item.count}
              </text>
              <text
                x={cx}
                y={height - 8}
                textAnchor="middle"
                fontSize="9"
                fill="var(--ob-ink-tertiary)"
              >
                {item.weekStart.slice(5)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function TimeInColumnSvgChart({
  items,
}: {
  items: BoardAnalyticsPayload["timeInColumn"];
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(960);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const next = Math.max(360, Math.floor(el.clientWidth));
      setWidth(next);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (items.length === 0) {
    return (
      <p className="py-8 text-center text-xs text-[var(--ob-ink-secondary)]">
        No column dwell data in selected range.
      </p>
    );
  }

  const height = 220;
  const padLeft = 52;
  const padRight = 28;
  const padTop = 18;
  const padBottom = 42;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxVal = Math.max(
    1,
    ...items.map((i) => Math.max(i.avgHours, i.medianHours))
  );

  const xFor = (idx: number) =>
    items.length === 1
      ? padLeft + plotW / 2
      : padLeft + (idx / (items.length - 1)) * plotW;
  const yFor = (val: number) => padTop + plotH - (val / maxVal) * plotH;

  const avgPoints = items.map((c, idx) => ({ x: xFor(idx), y: yFor(c.avgHours), c }));
  const medPoints = items.map((c, idx) => ({ x: xFor(idx), y: yFor(c.medianHours), c }));

  const toPolyline = (pts: Array<{ x: number; y: number }>) =>
    pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

  const areaPath =
    avgPoints.length > 0
      ? `M ${avgPoints[0].x.toFixed(1)},${(padTop + plotH).toFixed(1)} ` +
        avgPoints.map((p) => `L ${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ") +
        ` L ${avgPoints[avgPoints.length - 1].x.toFixed(1)},${(padTop + plotH).toFixed(1)} Z`
      : "";

  const ticks = [0, 0.5, 1];

  return (
    <div ref={containerRef} className="w-full space-y-2">
      <div className="flex items-center justify-end gap-4 text-[11px] text-[var(--ob-ink-secondary)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full bg-[var(--ob-accent)]" />
          <span>Average</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 border-t-2 border-dashed border-[var(--ob-ink-secondary)]" />
          <span>Median</span>
        </span>
      </div>

      <svg
        role="img"
        aria-label="Time in column line graph showing average and median dwell time per column"
        viewBox={`0 0 ${width} ${height}`}
        className="h-56 w-full"
      >
        <defs>
          <linearGradient id="ob-dwell-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--ob-accent)" stopOpacity="0.18" />
            <stop offset="100%" stopColor="var(--ob-accent)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {ticks.map((t) => {
          const val = t * maxVal;
          const y = yFor(val);
          return (
            <g key={t}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="var(--ob-border)"
                strokeDasharray={t === 0 ? undefined : "3 3"}
              />
              <text
                x={padLeft - 8}
                y={y + 3}
                textAnchor="end"
                fontSize="10"
                fontFamily="monospace"
                fill="var(--ob-ink-tertiary)"
              >
                {formatDurationHours(val)}
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill="url(#ob-dwell-area)" />}

        {medPoints.length > 1 && (
          <polyline
            fill="none"
            stroke="var(--ob-ink-secondary)"
            strokeWidth="1.75"
            strokeDasharray="4 4"
            points={toPolyline(medPoints)}
          />
        )}

        {avgPoints.length > 1 && (
          <polyline
            fill="none"
            stroke="var(--ob-accent)"
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={toPolyline(avgPoints)}
          />
        )}

        {items.map((col, idx) => {
          const x = xFor(idx);
          const yAvg = yFor(col.avgHours);
          const yMed = yFor(col.medianHours);
          const label = col.name.length > 14 ? `${col.name.slice(0, 12)}…` : col.name;
          return (
            <g key={col.columnId}>
              <circle
                cx={x}
                cy={yMed}
                r={3.2}
                fill="var(--ob-surface)"
                stroke="var(--ob-ink-secondary)"
                strokeWidth="1.75"
              >
                <title>{`${col.name}: median ${formatDurationHours(col.medianHours)} (${col.ticketCount} tickets)`}</title>
              </circle>
              <circle
                cx={x}
                cy={yAvg}
                r={4.2}
                fill={col.isDeleted ? "var(--ob-ink-tertiary)" : "var(--ob-accent)"}
                stroke="var(--ob-surface)"
                strokeWidth="1.5"
              >
                <title>{`${col.name}: avg ${formatDurationHours(col.avgHours)} · med ${formatDurationHours(col.medianHours)} (${col.ticketCount} tickets)${col.hasOpenIntervals ? " · includes open" : ""}`}</title>
              </circle>
              <text
                x={x}
                y={height - 16}
                textAnchor="middle"
                fontSize="10"
                fill="var(--ob-ink-secondary)"
              >
                {label}
              </text>
              <text
                x={x}
                y={height - 4}
                textAnchor="middle"
                fontSize="9"
                fontFamily="monospace"
                fill="var(--ob-ink-tertiary)"
              >
                {formatDurationHours(col.avgHours)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
