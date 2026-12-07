"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Award,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Download,
  Info,
  RefreshCw,
  Table as TableIcon,
} from "lucide-react";
import { Surface, Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import { formatDurationHours, type AnalyticsRange } from "@/lib/analytics/definitions";
import type { OrgAnalyticsResult } from "@/lib/analytics/org-analytics";

function OrgAnalyticsSkeleton() {
  return (
    <div className="space-y-5 p-4 sm:p-6" data-testid="org-analytics-skeleton">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <Surface
            key={i}
            variant="card"
            className="rounded-lg border border-[var(--ob-border)] p-4 space-y-2"
          >
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-6 w-16" />
            <Skeleton className="h-3 w-28" />
          </Surface>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <Surface
            key={i}
            variant="card"
            className="rounded-lg border border-[var(--ob-border)] p-4 space-y-3"
          >
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-44 w-full" />
          </Surface>
        ))}
      </div>
    </div>
  );
}

class OrgAnalyticsErrorBoundary extends React.Component<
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
          data-testid="org-analytics-error"
          className="m-4 flex flex-col items-center justify-center rounded-lg border border-red-500/30 bg-red-500/5 p-8 text-center"
        >
          <AlertCircle className="mb-2 h-6 w-6 text-[var(--ob-urgent)]" />
          <p className="text-sm font-medium text-[var(--ob-ink)]">
            Something went wrong rendering organization analytics.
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

function DeltaPill({ delta, lowerIsBetter = false }: { delta: number | null; lowerIsBetter?: boolean }) {
  if (delta === null) return null;
  const good = lowerIsBetter ? delta <= 0 : delta >= 0;
  const sign = delta > 0 ? "+" : "";
  return (
    <span
      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${good
          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
          : "bg-red-500/15 text-[var(--ob-urgent)]"
        }`}
    >
      {sign}
      {delta}%
    </span>
  );
}

export function OrgAnalyticsView({
  orgId,
  orgName,
  onOpenBoardAnalytics,
  onSelectTicket,
}: {
  orgId: string;
  orgName?: string;
  onOpenBoardAnalytics: (boardId: string) => void;
  onSelectTicket: (boardId: string, ticketId: string) => void;
}) {
  const [retryKey, setRetryKey] = useState(0);
  return (
    <OrgAnalyticsErrorBoundary onRetry={() => setRetryKey((k) => k + 1)}>
      <OrgAnalyticsViewInner
        key={retryKey}
        orgId={orgId}
        orgName={orgName}
        onOpenBoardAnalytics={onOpenBoardAnalytics}
        onSelectTicket={onSelectTicket}
      />
    </OrgAnalyticsErrorBoundary>
  );
}

function OrgAnalyticsViewInner({
  orgId,
  orgName,
  onOpenBoardAnalytics,
  onSelectTicket,
}: {
  orgId: string;
  orgName?: string;
  onOpenBoardAnalytics: (boardId: string) => void;
  onSelectTicket: (boardId: string, ticketId: string) => void;
}) {
  const [range, setRange] = useState<AnalyticsRange>("30d");
  const [teamId, setTeamId] = useState<string>("");
  const [projectId, setProjectId] = useState<string>("");
  const [data, setData] = useState<OrgAnalyticsResult | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRevalidating, setIsRevalidating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [flowTable, setFlowTable] = useState(false);
  const [stageTable, setStageTable] = useState(false);
  const [scatterTable, setScatterTable] = useState(false);
  const [dwellTable, setDwellTable] = useState(false);
  const [priorityTable, setPriorityTable] = useState(false);
  const [activityTable, setActivityTable] = useState(false);
  const [contribTable, setContribTable] = useState(false);
  const [expandedTeams, setExpandedTeams] = useState<Record<string, boolean>>({});
  const hasLoadedOnce = useRef(false);

  const fetchOrgAnalytics = useCallback(async () => {
    if (!orgId) return;
    if (hasLoadedOnce.current) setIsRevalidating(true);
    else setIsLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams({ range });
      if (teamId) qs.set("teamId", teamId);
      if (projectId) qs.set("projectId", projectId);
      const res = await fetch(`/api/orgs/${orgId}/analytics?${qs.toString()}`, {
        credentials: "same-origin",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.message || json.error || "Failed to load organization analytics");
      }
      hasLoadedOnce.current = true;
      setData(json);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load organization analytics");
    } finally {
      setIsLoading(false);
      setIsRevalidating(false);
    }
  }, [orgId, range, teamId, projectId]);

  useEffect(() => {
    hasLoadedOnce.current = false;
    setData(null);
    setTeamId("");
    setProjectId("");
  }, [orgId]);

  useEffect(() => {
    void fetchOrgAnalytics();
  }, [fetchOrgAnalytics]);

  const csvUrl = (() => {
    const qs = new URLSearchParams({ range, format: "csv" });
    if (teamId) qs.set("teamId", teamId);
    if (projectId) qs.set("projectId", projectId);
    return `/api/orgs/${orgId}/analytics?${qs.toString()}`;
  })();

  if (errorMsg && !data && !isLoading) {
    return (
      <div
        data-testid="org-analytics-error"
        className="m-4 flex flex-col items-center justify-center rounded-lg border border-red-500/30 bg-red-500/5 p-8 text-center"
      >
        <AlertCircle className="mb-2 h-6 w-6 text-[var(--ob-urgent)]" />
        <p className="text-sm font-medium text-[var(--ob-ink)]">{errorMsg}</p>
        <button
          type="button"
          onClick={() => void fetchOrgAnalytics()}
          className="mt-3 inline-flex items-center gap-1.5 rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-3 py-1.5 text-xs font-medium text-[var(--ob-ink)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      </div>
    );
  }

  const availableProjects = (data?.filters.projects || []).filter(
    (p) => !teamId || p.teamId === teamId
  );

  return (
    <div
      className="mx-auto max-w-7xl p-4 sm:p-6 space-y-6"
      data-testid="org-analytics-view"
    >
      {/* Header & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ob-border)] pb-4">
        <div>
          <h1 className="text-lg font-semibold text-[var(--ob-ink)]">
            {orgName ? `${orgName} Analytics` : "Organization Analytics"}
          </h1>
          {data && (
            <p className="mt-0.5 text-xs text-[var(--ob-ink-secondary)]">
              Cross-team delivery, bottleneck, and workload telemetry · Timezone:{" "}
              <span className="font-mono">{data.timezone}</span>
              {data.timezoneFallback ? " (fallback to UTC)" : ""}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data && (
            <>
              <select
                aria-label="Filter by team"
                data-testid="org-analytics-team-filter"
                value={teamId}
                onChange={(e) => {
                  setTeamId(e.target.value);
                  setProjectId("");
                }}
                className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2.5 py-1.5 text-xs text-[var(--ob-ink)]"
              >
                <option value="">All Teams</option>
                {data.filters.teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by project"
                data-testid="org-analytics-project-filter"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2.5 py-1.5 text-xs text-[var(--ob-ink)]"
              >
                <option value="">All Projects</option>
                {availableProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.key} · {p.name}
                  </option>
                ))}
              </select>
            </>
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
                data-testid={`org-analytics-range-${r}`}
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

          <a
            href={csvUrl}
            data-testid="org-analytics-export-csv"
            className="inline-flex items-center gap-1.5 rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ob-ink)] hover:bg-[var(--ob-surface-hover)]"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </a>
        </div>
      </div>

      <SkeletonRegion
        isLoading={isLoading}
        isRevalidating={isRevalidating}
        hasData={Boolean(data)}
        loadingLabel="Loading organization analytics"
        readyLabel="Organization analytics loaded"
        skeleton={<OrgAnalyticsSkeleton />}
        testId="org-analytics-region"
      >
        {data && (
          <div className="space-y-6">
            {data.kpis.hygiene.incompleteHistoryCount > 0 && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-[var(--ob-ink)]">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
                <span>
                  {data.kpis.hygiene.incompleteHistoryCount} ticket
                  {data.kpis.hygiene.incompleteHistoryCount === 1 ? "" : "s"} excluded from
                  time metrics due to incomplete activity history.
                </span>
              </div>
            )}

            {/* Section 1: Executive KPI Strip */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              <div className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4">
                <div className="flex items-center justify-between text-xs text-[var(--ob-ink-secondary)]">
                  <span>Cycle Time (Med)</span>
                  <DefinitionPopover title="Cycle Time" text={data.definitions.cycleTime} />
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="text-xl font-semibold text-[var(--ob-ink)] tabular-nums">
                    {formatDurationHours(data.kpis.cycleTime.medianHours)}
                  </span>
                  <DeltaPill delta={data.kpis.cycleTime.deltaPct} lowerIsBetter />
                </div>
                <div className="mt-1 text-[11px] text-[var(--ob-ink-tertiary)]">
                  Avg {formatDurationHours(data.kpis.cycleTime.avgHours)} ·{" "}
                  {data.kpis.cycleTime.count} tickets
                </div>
              </div>

              <div className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4">
                <div className="flex items-center justify-between text-xs text-[var(--ob-ink-secondary)]">
                  <span>Lead Time (Med)</span>
                  <DefinitionPopover title="Lead Time" text={data.definitions.leadTime} />
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="text-xl font-semibold text-[var(--ob-ink)] tabular-nums">
                    {formatDurationHours(data.kpis.leadTime.medianHours)}
                  </span>
                  <DeltaPill delta={data.kpis.leadTime.deltaPct} lowerIsBetter />
                </div>
                <div className="mt-1 text-[11px] text-[var(--ob-ink-tertiary)]">
                  Avg {formatDurationHours(data.kpis.leadTime.avgHours)} ·{" "}
                  {data.kpis.leadTime.count} completed
                </div>
              </div>

              <div className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4">
                <div className="flex items-center justify-between text-xs text-[var(--ob-ink-secondary)]">
                  <span>Throughput ({data.range})</span>
                  <DefinitionPopover title="Throughput" text={data.definitions.throughput} />
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="text-xl font-semibold text-[var(--ob-ink)] tabular-nums">
                    {data.kpis.throughput.completedCount}
                  </span>
                  <DeltaPill delta={data.kpis.throughput.deltaPct} />
                </div>
                <div className="mt-1 text-[11px] text-[var(--ob-ink-tertiary)]">
                  Reopen: {data.kpis.throughput.reopenCount} (
                  {data.kpis.throughput.reopenRatePct !== null
                    ? `${data.kpis.throughput.reopenRatePct}%`
                    : "0%"}
                  )
                </div>
              </div>

              <div className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4">
                <div className="flex items-center justify-between text-xs text-[var(--ob-ink-secondary)]">
                  <span>Active WIP</span>
                  <DefinitionPopover title="WIP" text={data.definitions.wip} />
                </div>
                <div className="mt-1.5 text-xl font-semibold text-[var(--ob-ink)] tabular-nums">
                  {data.kpis.wip.totalActiveWip}
                </div>
                <div className="mt-1 text-[11px] text-[var(--ob-ink-tertiary)]">
                  {data.kpis.wip.overLimitColumns > 0 ? (
                    <span className="inline-flex items-center gap-1 font-medium text-[var(--ob-urgent)]">
                      <AlertTriangle className="h-3 w-3" />
                      {data.kpis.wip.overLimitColumns} over WIP limit
                    </span>
                  ) : (
                    "All columns within limit"
                  )}
                </div>
              </div>

              <div className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4">
                <div className="text-xs text-[var(--ob-ink-secondary)]">Schedule Health</div>
                <div className="mt-1.5 text-xl font-semibold text-[var(--ob-ink)] tabular-nums">
                  {data.kpis.schedule.overdueCount}
                  <span className="ml-1 text-xs font-normal text-[var(--ob-ink-secondary)]">
                    overdue
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-[var(--ob-ink-tertiary)]">
                  Due next 7d: {data.kpis.schedule.dueSoonCount}
                </div>
              </div>

              <div className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4">
                <div className="text-xs text-[var(--ob-ink-secondary)]">Backlog Hygiene</div>
                <div className="mt-1.5 text-xl font-semibold text-[var(--ob-ink)] tabular-nums">
                  {data.kpis.hygiene.unassignedOpenCount}
                  <span className="ml-1 text-xs font-normal text-[var(--ob-ink-secondary)]">
                    unassigned
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-[var(--ob-ink-tertiary)]">
                  Stale (&gt;14d): {data.bottlenecks.risk.staleOver14d}
                </div>
              </div>
            </div>

            {/* Section 2: Delivery Flow & Backlog Growth */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <section className="flex flex-col justify-between rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-[var(--ob-ink)]">
                    Created vs. Completed Weekly Trend
                  </h2>
                  <button
                    type="button"
                    data-testid="toggle-org-flow-table"
                    onClick={() => setFlowTable((p) => !p)}
                    className="inline-flex items-center gap-1 rounded border border-[var(--ob-border)] px-2 py-1 text-[11px] text-[var(--ob-ink-secondary)] hover:text-[var(--ob-ink)]"
                  >
                    {flowTable ? (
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

                {flowTable ? (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[var(--ob-border)] text-[11px] text-[var(--ob-ink-secondary)]">
                      <tr>
                        <th className="py-1.5">Week (Mon)</th>
                        <th className="py-1.5 text-right">Created</th>
                        <th className="py-1.5 text-right">Completed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ob-border)]">
                      {data.deliveryFlow.weekly.map((w) => (
                        <tr key={w.weekStart}>
                          <td className="py-1.5 font-mono text-[11px]">{w.weekStart}</td>
                          <td className="py-1.5 text-right font-mono">{w.created}</td>
                          <td className="py-1.5 text-right font-mono">{w.completed}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <CreatedVsCompletedSvg items={data.deliveryFlow.weekly} />
                )}
              </section>

              <section className="flex flex-col justify-between rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-[var(--ob-ink)]">
                    Stage Distribution by Team
                  </h2>
                  <button
                    type="button"
                    data-testid="toggle-org-stage-table"
                    onClick={() => setStageTable((p) => !p)}
                    className="inline-flex items-center gap-1 rounded border border-[var(--ob-border)] px-2 py-1 text-[11px] text-[var(--ob-ink-secondary)] hover:text-[var(--ob-ink)]"
                  >
                    {stageTable ? (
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

                {stageTable ? (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[var(--ob-border)] text-[11px] text-[var(--ob-ink-secondary)]">
                      <tr>
                        <th className="py-1.5">Team</th>
                        <th className="py-1.5 text-right">Todo</th>
                        <th className="py-1.5 text-right">Active</th>
                        <th className="py-1.5 text-right">Done</th>
                        <th className="py-1.5 text-right">Overdue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ob-border)]">
                      {data.deliveryFlow.stageByTeam.map((s) => (
                        <tr key={s.teamId}>
                          <td className="py-1.5 font-medium">{s.teamName}</td>
                          <td className="py-1.5 text-right font-mono">{s.todo}</td>
                          <td className="py-1.5 text-right font-mono">{s.active}</td>
                          <td className="py-1.5 text-right font-mono">{s.done}</td>
                          <td className="py-1.5 text-right font-mono">{s.overdueCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="space-y-3">
                    {data.deliveryFlow.stageByTeam.length === 0 ? (
                      <p className="py-8 text-center text-xs text-[var(--ob-ink-secondary)]">
                        No teams in scope.
                      </p>
                    ) : (
                      data.deliveryFlow.stageByTeam.map((s) => {
                        const sum = Math.max(1, s.todo + s.active + s.done);
                        return (
                          <div key={s.teamId} className="space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="font-medium text-[var(--ob-ink)]">
                                {s.teamName}
                              </span>
                              <div className="flex items-center gap-2 text-[11px] font-mono text-[var(--ob-ink-secondary)]">
                                {s.overLimitColumns > 0 && (
                                  <span className="inline-flex items-center gap-1 rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ob-urgent)]">
                                    <AlertTriangle className="h-3 w-3" />
                                    {s.overLimitColumns} over WIP
                                  </span>
                                )}
                                {s.overdueCount > 0 && (
                                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                    {s.overdueCount} overdue
                                  </span>
                                )}
                                <span>
                                  {s.todo} / {s.active} / {s.done}
                                </span>
                              </div>
                            </div>
                            <div
                              role="img"
                              aria-label={`${s.teamName}: ${s.todo} todo, ${s.active} active, ${s.done} done`}
                              className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--ob-surface-muted)]"
                            >
                              {s.todo > 0 && (
                                <div
                                  className="h-full bg-slate-400"
                                  style={{ width: `${(s.todo / sum) * 100}%` }}
                                />
                              )}
                              {s.active > 0 && (
                                <div
                                  className="h-full bg-[var(--ob-accent)]"
                                  style={{ width: `${(s.active / sum) * 100}%` }}
                                />
                              )}
                              {s.done > 0 && (
                                <div
                                  className="h-full bg-emerald-500"
                                  style={{ width: `${(s.done / sum) * 100}%` }}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div className="flex items-center gap-4 pt-1 text-[11px] text-[var(--ob-ink-tertiary)]">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-slate-400" /> Todo
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-[var(--ob-accent)]" /> Active
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-emerald-500" /> Done
                      </span>
                    </div>
                  </div>
                )}
              </section>
            </div>

            {/* Section 3: Team Speed vs Output & Expandable Matrix */}
            <section className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-[var(--ob-ink)]">
                  Team &amp; Board Performance Matrix
                </h2>
                <button
                  type="button"
                  data-testid="toggle-org-scatter-table"
                  onClick={() => setScatterTable((p) => !p)}
                  className="inline-flex items-center gap-1 rounded border border-[var(--ob-border)] px-2 py-1 text-[11px] text-[var(--ob-ink-secondary)] hover:text-[var(--ob-ink)]"
                >
                  {scatterTable ? (
                    <>
                      <BarChart3 className="h-3 w-3" /> Scatter Chart
                    </>
                  ) : (
                    <>
                      <TableIcon className="h-3 w-3" /> Matrix Only
                    </>
                  )}
                </button>
              </div>

              {!scatterTable && <TeamQuadrantScatterSvg teams={data.teamMatrix} />}

              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead className="border-b border-[var(--ob-border)] text-[11px] text-[var(--ob-ink-secondary)]">
                    <tr>
                      <th className="py-2 pr-3">Team / Board</th>
                      <th className="py-2 px-2 text-right">Completed</th>
                      <th className="py-2 px-2 text-right">Cycle (Med)</th>
                      <th className="py-2 px-2 text-right">Lead (Med)</th>
                      <th className="py-2 px-2 text-right">Active WIP</th>
                      <th className="py-2 px-2 text-right">Over WIP</th>
                      <th className="py-2 px-2 text-right">Overdue</th>
                      <th className="py-2 px-2 text-right">Unassigned</th>
                      <th className="py-2 pl-2 text-right">Reopen %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ob-border)]">
                    {data.teamMatrix.map((tm) => {
                      const isExpanded = Boolean(expandedTeams[tm.teamId]);
                      return (
                        <React.Fragment key={tm.teamId}>
                          <tr className="hover:bg-[var(--ob-surface-hover)]">
                            <td className="py-2 pr-3 font-semibold text-[var(--ob-ink)]">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedTeams((p) => ({
                                    ...p,
                                    [tm.teamId]: !p[tm.teamId],
                                  }))
                                }
                                className="inline-flex items-center gap-1.5 hover:text-[var(--ob-accent)]"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5" />
                                )}
                                <span>{tm.teamName}</span>
                              </button>
                            </td>
                            <td className="py-2 px-2 text-right font-mono">{tm.completedCount}</td>
                            <td className="py-2 px-2 text-right font-mono">
                              {formatDurationHours(tm.medianCycleTimeHours)}
                            </td>
                            <td className="py-2 px-2 text-right font-mono">
                              {formatDurationHours(tm.medianLeadTimeHours)}
                            </td>
                            <td className="py-2 px-2 text-right font-mono">{tm.activeWip}</td>
                            <td className="py-2 px-2 text-right font-mono">
                              {tm.overLimitColumns > 0 ? (
                                <span className="text-[var(--ob-urgent)] font-semibold">
                                  {tm.overLimitColumns}
                                </span>
                              ) : (
                                0
                              )}
                            </td>
                            <td className="py-2 px-2 text-right font-mono">{tm.overdueCount}</td>
                            <td className="py-2 px-2 text-right font-mono">{tm.unassignedCount}</td>
                            <td className="py-2 pl-2 text-right font-mono">
                              {tm.reopenRatePct !== null ? `${tm.reopenRatePct}%` : "—"}
                            </td>
                          </tr>
                          {isExpanded &&
                            tm.boards.map((b) => (
                              <tr
                                key={b.boardId}
                                className="bg-[var(--ob-surface-muted)]/40 text-[var(--ob-ink-secondary)]"
                              >
                                <td className="py-1.5 pl-7 pr-3">
                                  <button
                                    type="button"
                                    onClick={() => onOpenBoardAnalytics(b.boardId)}
                                    className="hover:text-[var(--ob-accent)] hover:underline"
                                  >
                                    {b.projectKey} · {b.boardName}
                                  </button>
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono">
                                  {b.completedCount}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono">
                                  {formatDurationHours(b.medianCycleTimeHours)}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono">
                                  {formatDurationHours(b.medianLeadTimeHours)}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono">{b.activeWip}</td>
                                <td className="py-1.5 px-2 text-right font-mono">
                                  {b.overLimitColumns}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono">
                                  {b.overdueCount}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono">
                                  {b.unassignedCount}
                                </td>
                                <td className="py-1.5 pl-2 text-right font-mono">
                                  {b.reopenRatePct !== null ? `${b.reopenRatePct}%` : "—"}
                                </td>
                              </tr>
                            ))}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Section 4: Bottlenecks & Priority Risk */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <section className="lg:col-span-2 rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-[var(--ob-ink)]">
                    Slowest Columns Across Organization
                  </h2>
                  <button
                    type="button"
                    data-testid="toggle-org-dwell-table"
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
                        <th className="py-1.5">Board</th>
                        <th className="py-1.5 text-right">Avg</th>
                        <th className="py-1.5 text-right">Median</th>
                        <th className="py-1.5 text-right">Tickets</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ob-border)]">
                      {data.bottlenecks.slowestColumns.map((c) => (
                        <tr key={c.columnId}>
                          <td className="py-1.5 font-medium">{c.name}</td>
                          <td className="py-1.5 text-[var(--ob-ink-secondary)]">{c.boardName}</td>
                          <td className="py-1.5 text-right font-mono">
                            {formatDurationHours(c.avgHours)}
                          </td>
                          <td className="py-1.5 text-right font-mono">
                            {formatDurationHours(c.medianHours)}
                          </td>
                          <td className="py-1.5 text-right font-mono">{c.ticketCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <SlowestColumnsLineSvg items={data.bottlenecks.slowestColumns} />
                )}
              </section>

              <section className="flex flex-col justify-between rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-[var(--ob-ink)]">
                    Priority &amp; Risk Mix
                  </h2>
                  <button
                    type="button"
                    data-testid="toggle-org-priority-table"
                    onClick={() => setPriorityTable((p) => !p)}
                    className="inline-flex items-center gap-1 rounded border border-[var(--ob-border)] px-2 py-1 text-[11px] text-[var(--ob-ink-secondary)] hover:text-[var(--ob-ink)]"
                  >
                    {priorityTable ? (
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

                {priorityTable ? (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[var(--ob-border)] text-[11px] text-[var(--ob-ink-secondary)]">
                      <tr>
                        <th className="py-1.5">Priority</th>
                        <th className="py-1.5 text-right">Open Tickets</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ob-border)]">
                      {data.bottlenecks.priorityBreakdown.map((p) => (
                        <tr key={p.priority}>
                          <td className="py-1.5 capitalize font-medium">{p.priority}</td>
                          <td className="py-1.5 text-right font-mono">{p.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <PriorityDonutSvg items={data.bottlenecks.priorityBreakdown} />
                )}

                <div className="grid grid-cols-3 gap-2 border-t border-[var(--ob-border)] pt-3 text-center">
                  <div>
                    <div className="font-mono text-sm font-semibold text-[var(--ob-urgent)]">
                      {data.bottlenecks.risk.urgentHighOverdue}
                    </div>
                    <div className="text-[10px] text-[var(--ob-ink-secondary)]">
                      Urgent/High Overdue
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-sm font-semibold text-amber-600 dark:text-amber-400">
                      {data.bottlenecks.risk.urgentHighUnassigned}
                    </div>
                    <div className="text-[10px] text-[var(--ob-ink-secondary)]">
                      Urgent/High Unassigned
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-sm font-semibold text-[var(--ob-ink)]">
                      {data.bottlenecks.risk.staleOver14d}
                    </div>
                    <div className="text-[10px] text-[var(--ob-ink-secondary)]">
                      Stale (&gt;14d)
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-[var(--ob-border)] pt-3">
                  {data.bottlenecks.stageDwell.map((sd) => (
                    <div
                      key={sd.stage}
                      className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2.5 py-2"
                    >
                      <div className="text-[10px] font-medium uppercase tracking-wide text-[var(--ob-ink-tertiary)]">
                        {sd.stage === "todo" ? "Todo Stage Dwell" : "Active Stage Dwell"}
                      </div>
                      <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--ob-ink)]">
                        {formatDurationHours(sd.avgHours)} avg
                        <span className="ml-1.5 font-normal text-[var(--ob-ink-secondary)]">
                          · {formatDurationHours(sd.medianHours)} med
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>

            {/* Section 5: Engineering Activity & Rework */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <section className="flex flex-col justify-between rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-[var(--ob-ink)]">
                    Engineering Activity by Source ({data.range})
                  </h2>
                  <button
                    type="button"
                    data-testid="toggle-org-activity-table"
                    onClick={() => setActivityTable((p) => !p)}
                    className="inline-flex items-center gap-1 rounded border border-[var(--ob-border)] px-2 py-1 text-[11px] text-[var(--ob-ink-secondary)] hover:text-[var(--ob-ink)]"
                  >
                    {activityTable ? (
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

                <div className="flex gap-4 text-xs text-[var(--ob-ink-secondary)]">
                  <span>
                    Comments:{" "}
                    <strong className="font-mono text-[var(--ob-ink)]">
                      {data.engineeringActivity.commentsInRange}
                    </strong>
                  </span>
                  <span>
                    Forge Links:{" "}
                    <strong className="font-mono text-[var(--ob-ink)]">
                      {data.engineeringActivity.linksInRange}
                    </strong>
                  </span>
                </div>

                {activityTable ? (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[var(--ob-border)] text-[11px] text-[var(--ob-ink-secondary)]">
                      <tr>
                        <th className="py-1.5">Source</th>
                        <th className="py-1.5 text-right">Events</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ob-border)]">
                      {data.engineeringActivity.bySource.map((s) => (
                        <tr key={s.source}>
                          <td className="py-1.5 capitalize font-medium">{s.source}</td>
                          <td className="py-1.5 text-right font-mono">{s.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="space-y-2">
                    {(() => {
                      const maxSrc = Math.max(
                        1,
                        ...data.engineeringActivity.bySource.map((s) => s.count)
                      );
                      return data.engineeringActivity.bySource.map((s) => (
                        <div key={s.source} className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="capitalize font-medium">{s.source}</span>
                            <span className="font-mono text-[11px] text-[var(--ob-ink-secondary)]">
                              {s.count}
                            </span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--ob-surface-muted)]">
                            <div
                              className="h-full rounded-full bg-[var(--ob-accent)]"
                              style={{ width: `${Math.round((s.count / maxSrc) * 100)}%` }}
                            />
                          </div>
                        </div>
                      ));
                    })()}
                  </div>
                )}
              </section>

              <section className="flex flex-col justify-between rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-3">
                <div className="flex items-center gap-1.5">
                  <Activity className="h-3.5 w-3.5 text-[var(--ob-ink-secondary)]" />
                  <h2 className="text-xs font-semibold text-[var(--ob-ink)]">
                    Top Reopened Tickets ({data.range})
                  </h2>
                </div>
                {data.engineeringActivity.topReopenedTickets.length === 0 ? (
                  <p className="py-8 text-center text-xs text-[var(--ob-ink-secondary)]">
                    No reopened tickets in the selected window.
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--ob-border)] text-xs">
                    {data.engineeringActivity.topReopenedTickets.map((t) => (
                      <li key={t.id} className="flex items-center justify-between gap-2 py-2">
                        <button
                          type="button"
                          onClick={() => onSelectTicket(t.boardId, t.id)}
                          className="min-w-0 flex-1 truncate text-left hover:underline"
                        >
                          <span className="mr-2 font-mono font-semibold text-[var(--ob-accent)]">
                            {t.key}
                          </span>
                          <span className="text-[var(--ob-ink)]">{t.title}</span>
                        </button>
                        <span className="shrink-0 rounded bg-red-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--ob-urgent)]">
                          {t.reopenCount}x reopened
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {/* Section 6: Org-wide Contributor Performance */}
            <section
              data-testid="org-analytics-contributors"
              className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-xs font-semibold text-[var(--ob-ink)]">
                    Organization Contributors ({data.range})
                  </h2>
                  <p className="text-[11px] text-[var(--ob-ink-tertiary)]">
                    Ranked by completed tickets and fastest median cycle time across all boards
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="toggle-org-contrib-table"
                  onClick={() => setContribTable((p) => !p)}
                  className="inline-flex items-center gap-1 rounded border border-[var(--ob-border)] px-2 py-1 text-[11px] text-[var(--ob-ink-secondary)] hover:text-[var(--ob-ink)]"
                >
                  {contribTable ? (
                    <>
                      <BarChart3 className="h-3 w-3" /> Cards
                    </>
                  ) : (
                    <>
                      <TableIcon className="h-3 w-3" /> View as table
                    </>
                  )}
                </button>
              </div>

              {data.contributors.length === 0 ? (
                <p className="py-8 text-center text-xs text-[var(--ob-ink-secondary)]">
                  No contributor activity in selected scope.
                </p>
              ) : contribTable ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-xs">
                    <thead className="border-b border-[var(--ob-border)] text-[11px] text-[var(--ob-ink-secondary)]">
                      <tr>
                        <th className="py-2 pr-3">Contributor</th>
                        <th className="py-2 px-2">Teams</th>
                        <th className="py-2 px-2 text-right">Completed</th>
                        <th className="py-2 px-2 text-right">Cycle (Med)</th>
                        <th className="py-2 px-2 text-right">Lead (Med)</th>
                        <th className="py-2 px-2 text-right">Active WIP</th>
                        <th className="py-2 pl-2 text-right">Overdue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ob-border)]">
                      {data.contributors.map((c) => (
                        <tr key={c.userId || "__unassigned"}>
                          <td className="py-2 pr-3 font-medium">{c.name}</td>
                          <td className="py-2 px-2 text-[11px] text-[var(--ob-ink-secondary)]">
                            {c.teams.join(", ") || "—"}
                          </td>
                          <td className="py-2 px-2 text-right font-mono font-semibold">
                            {c.completedCount}
                          </td>
                          <td className="py-2 px-2 text-right font-mono">
                            {formatDurationHours(c.medianCycleTimeHours)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono">
                            {formatDurationHours(c.medianLeadTimeHours)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono">{c.activeWipCount}</td>
                          <td className="py-2 pl-2 text-right font-mono">{c.overdueCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                (() => {
                  const unassigned = data.contributors.find((c) => c.userId === null);
                  const ranked = data.contributors.filter((c) => c.userId !== null);
                  const topUid = ranked.find((c) => c.completedCount > 0)?.userId;
                  const hasCompleted = ranked.some((c) => c.completedCount > 0);
                  const totalDone = Math.max(
                    1,
                    ranked.reduce((s, c) => s + c.completedCount, 0)
                  );
                  const totalWip = Math.max(
                    1,
                    ranked.reduce((s, c) => s + c.activeWipCount, 0)
                  );
                  return (
                    <div className="space-y-3">
                      {unassigned && (unassigned.completedCount > 0 || unassigned.activeWipCount > 0) && (
                        <div className="flex flex-wrap items-center gap-3 rounded-md border border-dashed border-[var(--ob-border)] bg-[var(--ob-bg)] px-3 py-2 text-xs text-[var(--ob-ink-secondary)]">
                          <span className="font-medium text-[var(--ob-ink)]">Unassigned tickets:</span>
                          <span className="font-mono">{unassigned.completedCount} done</span>
                          <span className="font-mono">{unassigned.activeWipCount} wip</span>
                          {unassigned.overdueCount > 0 && (
                            <span className="font-mono text-[var(--ob-urgent)]">
                              {unassigned.overdueCount} overdue
                            </span>
                          )}
                        </div>
                      )}
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {ranked.map((c, idx) => {
                          const isTop = c.userId === topUid;
                          const val = hasCompleted ? c.completedCount : c.activeWipCount;
                          const denom = hasCompleted ? totalDone : totalWip;
                          const pct = val === 0 ? 0 : Math.min(100, Math.round((val / denom) * 100));
                          const r = 19;
                          const circ = 2 * Math.PI * r;
                          const offset = circ - (pct / 100) * circ;
                          return (
                            <div
                              key={c.userId}
                              className={`flex items-center gap-3.5 rounded-lg border p-3.5 ${isTop
                                  ? "border-emerald-500/40 bg-emerald-500/5"
                                  : "border-[var(--ob-border)] bg-[var(--ob-bg)]"
                                }`}
                            >
                              <div className="relative flex h-12 w-12 shrink-0 items-center justify-center">
                                <svg viewBox="0 0 48 48" className="h-12 w-12 -rotate-90">
                                  <circle
                                    cx="24"
                                    cy="24"
                                    r={r}
                                    fill="none"
                                    stroke="var(--ob-surface-muted)"
                                    strokeWidth="4.5"
                                  />
                                  {pct > 0 && (
                                    <circle
                                      cx="24"
                                      cy="24"
                                      r={r}
                                      fill="none"
                                      stroke={isTop ? "#10B981" : "var(--ob-accent)"}
                                      strokeWidth="4.5"
                                      strokeLinecap="round"
                                      strokeDasharray={circ}
                                      strokeDashoffset={offset}
                                    />
                                  )}
                                </svg>
                                <span className="absolute font-mono text-xs font-semibold tabular-nums">
                                  {val}
                                </span>
                              </div>
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono text-[10px] font-semibold text-[var(--ob-ink-tertiary)]">
                                    #{idx + 1}
                                  </span>
                                  <span className="truncate text-xs font-semibold text-[var(--ob-ink)]">
                                    {c.name}
                                  </span>
                                  {isTop && (
                                    <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                      <Award className="h-2.5 w-2.5" /> Top
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap gap-x-2.5 font-mono text-[11px] text-[var(--ob-ink-secondary)]">
                                  <span>{c.completedCount} done</span>
                                  <span>cyc {formatDurationHours(c.medianCycleTimeHours)}</span>
                                  <span>{c.activeWipCount} wip</span>
                                  {c.overdueCount > 0 && (
                                    <span className="text-[var(--ob-urgent)]">
                                      {c.overdueCount} overdue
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
                })()
              )}
            </section>
          </div>
        )}
      </SkeletonRegion>
    </div>
  );
}

function CreatedVsCompletedSvg({
  items,
}: {
  items: Array<{ weekStart: string; created: number; completed: number }>;
}) {
  if (items.length === 0) {
    return (
      <p className="py-8 text-center text-xs text-[var(--ob-ink-secondary)]">
        No weeks in selected range.
      </p>
    );
  }
  const max = Math.max(1, ...items.flatMap((i) => [i.created, i.completed]));
  const width = 460;
  const height = 175;
  const padLeft = 30;
  const padRight = 12;
  const padTop = 18;
  const padBottom = 26;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const slotW = chartW / items.length;
  const barW = Math.min(34, Math.max(10, Math.floor(slotW * 0.5)));

  const linePts = items
    .map((item, idx) => {
      const cx = padLeft + idx * slotW + slotW / 2;
      const y = padTop + chartH - (item.created / max) * chartH;
      return `${cx.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-end gap-4 text-[11px] text-[var(--ob-ink-secondary)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-[var(--ob-accent)]" /> Completed
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 bg-[var(--ob-ink)]" /> Created
        </span>
      </div>
      <svg
        role="img"
        aria-label="Weekly created versus completed chart"
        viewBox={`0 0 ${width} ${height}`}
        className="h-44 w-full"
      >
        {[0, max].map((t) => {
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
          const h = item.completed === 0 ? 0 : Math.max(3, Math.round((item.completed / max) * chartH));
          return (
            <g key={item.weekStart}>
              <title>{`${item.weekStart}: ${item.completed} completed, ${item.created} created`}</title>
              {h > 0 && (
                <rect
                  x={cx - barW / 2}
                  y={padTop + chartH - h}
                  width={barW}
                  height={h}
                  rx={3}
                  fill="var(--ob-accent)"
                  opacity={0.85}
                />
              )}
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

        {items.length > 1 && (
          <polyline
            fill="none"
            stroke="var(--ob-ink)"
            strokeWidth="1.75"
            points={linePts}
          />
        )}
        {items.map((item, idx) => {
          const cx = padLeft + idx * slotW + slotW / 2;
          const y = padTop + chartH - (item.created / max) * chartH;
          return (
            <circle key={`pt-${item.weekStart}`} cx={cx} cy={y} r={3} fill="var(--ob-ink)">
              <title>{`${item.weekStart}: ${item.created} created`}</title>
            </circle>
          );
        })}
      </svg>
    </div>
  );
}

function TeamQuadrantScatterSvg({
  teams,
}: {
  teams: OrgAnalyticsResult["teamMatrix"];
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(960);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => setWidth(Math.max(360, Math.floor(el.clientWidth)));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (teams.length === 0) return null;
  const height = 270;
  const padLeft = 72;
  const padRight = 32;
  const padTop = 26;
  const padBottom = 42;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const midX = padLeft + plotW / 2;
  const midY = padTop + plotH / 2;

  const rawMaxX = Math.max(1, ...teams.map((t) => t.completedCount));
  const rawMaxY = Math.max(1, ...teams.map((t) => t.medianCycleTimeHours ?? 0));
  const maxX = rawMaxX * 1.15;
  const maxY = rawMaxY * 1.35;
  const maxWip = Math.max(1, ...teams.map((t) => t.activeWip));

  return (
    <div ref={containerRef} className="w-full space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ob-ink-secondary)]">
        <span className="font-medium">Team Speed vs. Output</span>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--ob-accent)]/80" />
            <span>Size = Active WIP</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border-2 border-[var(--ob-urgent)] bg-[var(--ob-accent)]/50" />
            <span>Red ring = Over WIP / Overdue</span>
          </span>
        </div>
      </div>

      <svg
        role="img"
        aria-label="Team speed versus output scatter plot"
        viewBox={`0 0 ${width} ${height}`}
        className="h-[270px] w-full rounded-md border border-[var(--ob-border)] bg-[var(--ob-bg)]"
      >
        <rect x={padLeft} y={padTop} width={plotW / 2} height={plotH / 2} fill="rgba(239, 68, 68, 0.05)" />
        <rect x={midX} y={padTop} width={plotW / 2} height={plotH / 2} fill="rgba(245, 158, 11, 0.04)" />
        <rect x={padLeft} y={midY} width={plotW / 2} height={plotH / 2} fill="rgba(148, 163, 184, 0.04)" />
        <rect x={midX} y={midY} width={plotW / 2} height={plotH / 2} fill="rgba(16, 185, 129, 0.07)" />

        <rect
          x={padLeft}
          y={padTop}
          width={plotW}
          height={plotH}
          fill="none"
          stroke="var(--ob-border)"
          strokeWidth="1.25"
        />

        <line
          x1={midX}
          y1={padTop}
          x2={midX}
          y2={padTop + plotH}
          stroke="var(--ob-ink-tertiary)"
          strokeOpacity="0.45"
          strokeWidth="1.25"
          strokeDasharray="4 4"
        />
        <line
          x1={padLeft}
          y1={midY}
          x2={width - padRight}
          y2={midY}
          stroke="var(--ob-ink-tertiary)"
          strokeOpacity="0.45"
          strokeWidth="1.25"
          strokeDasharray="4 4"
        />

        <text x={padLeft - 8} y={padTop + 6} textAnchor="end" fontSize="9.5" fontFamily="monospace" fill="var(--ob-ink-secondary)">
          {formatDurationHours(maxY)}
        </text>
        <text x={padLeft - 8} y={midY + 3} textAnchor="end" fontSize="9.5" fontFamily="monospace" fill="var(--ob-ink-tertiary)">
          {formatDurationHours(maxY / 2)}
        </text>
        <text x={padLeft - 8} y={padTop + plotH} textAnchor="end" fontSize="9.5" fontFamily="monospace" fill="var(--ob-ink-secondary)">
          0h
        </text>
        <text
          x={16}
          y={midY}
          textAnchor="middle"
          fontSize="9.5"
          fontWeight="600"
          fill="var(--ob-ink-secondary)"
          transform={`rotate(-90 16 ${midY})`}
        >
          ← Faster · Cycle Time · Slower →
        </text>

        <text x={padLeft} y={padTop + plotH + 14} textAnchor="middle" fontSize="9.5" fontFamily="monospace" fill="var(--ob-ink-tertiary)">
          0
        </text>
        <text x={midX} y={padTop + plotH + 14} textAnchor="middle" fontSize="9.5" fontFamily="monospace" fill="var(--ob-ink-tertiary)">
          {Math.round(maxX / 2)}
        </text>
        <text x={width - padRight} y={padTop + plotH + 14} textAnchor="middle" fontSize="9.5" fontFamily="monospace" fill="var(--ob-ink-tertiary)">
          {Math.round(maxX)}
        </text>

        <text x={padLeft + 10} y={padTop + 16} fontSize="10" fontWeight="600" fill="#DC2626">
          Slow · Low Output
        </text>
        <text x={width - padRight - 10} y={padTop + 16} textAnchor="end" fontSize="10" fontWeight="600" fill="#D97706">
          Slow · High Output
        </text>
        <text x={padLeft + 10} y={padTop + plotH - 10} fontSize="10" fontWeight="600" fill="var(--ob-ink-secondary)">
          Fast · Low Output
        </text>
        <text x={width - padRight - 10} y={padTop + plotH - 10} textAnchor="end" fontSize="10" fontWeight="600" fill="#059669">
          Fast · High Output (Ideal)
        </text>

        {teams.map((t, idx) => {
          const x = padLeft + (t.completedCount / maxX) * plotW;
          const y = padTop + plotH - ((t.medianCycleTimeHours ?? 0) / maxY) * plotH;
          const r = 8 + Math.round((t.activeWip / maxWip) * 9);
          const hasRisk = t.overLimitColumns > 0 || t.overdueCount > 0;
          const placeBelow = y - r - 18 < padTop || idx % 2 === 1;
          const labelY = placeBelow ? y + r + 14 : y - r - 7;
          return (
            <g key={t.teamId}>
              <title>{`${t.teamName}: ${t.completedCount} completed, median cycle ${formatDurationHours(t.medianCycleTimeHours)}, ${t.activeWip} active WIP`}</title>
              <circle
                cx={x}
                cy={y}
                r={r}
                fill="var(--ob-accent)"
                fillOpacity={0.82}
                stroke={hasRisk ? "var(--ob-urgent)" : "var(--ob-surface)"}
                strokeWidth={2.25}
              />
              <text
                x={x}
                y={labelY}
                textAnchor="middle"
                fontSize="10.5"
                fontWeight="600"
                fill="var(--ob-ink)"
              >
                {t.teamName}
              </text>
            </g>
          );
        })}

        <text x={midX} y={height - 8} textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--ob-ink-secondary)">
          Completed Tickets →
        </text>
      </svg>
    </div>
  );
}

function SlowestColumnsLineSvg({
  items,
}: {
  items: OrgAnalyticsResult["bottlenecks"]["slowestColumns"];
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(760);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => setWidth(Math.max(340, Math.floor(el.clientWidth)));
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

  const height = 210;
  const padLeft = 52;
  const padRight = 28;
  const padTop = 18;
  const padBottom = 42;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const maxVal = Math.max(1, ...items.map((i) => Math.max(i.avgHours, i.medianHours)));

  const xFor = (idx: number) =>
    items.length === 1 ? padLeft + plotW / 2 : padLeft + (idx / (items.length - 1)) * plotW;
  const yFor = (val: number) => padTop + plotH - (val / maxVal) * plotH;

  const avgPts = items.map((c, i) => `${xFor(i).toFixed(1)},${yFor(c.avgHours).toFixed(1)}`).join(" ");
  const medPts = items.map((c, i) => `${xFor(i).toFixed(1)},${yFor(c.medianHours).toFixed(1)}`).join(" ");

  return (
    <div ref={containerRef} className="w-full space-y-2">
      <svg
        role="img"
        aria-label="Slowest columns line graph"
        viewBox={`0 0 ${width} ${height}`}
        className="h-52 w-full"
      >
        {[0, 0.5, 1].map((t) => {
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
              <text x={padLeft - 8} y={y + 3} textAnchor="end" fontSize="10" fontFamily="monospace" fill="var(--ob-ink-tertiary)">
                {formatDurationHours(val)}
              </text>
            </g>
          );
        })}
        {items.length > 1 && (
          <>
            <polyline fill="none" stroke="var(--ob-ink-secondary)" strokeWidth="1.5" strokeDasharray="4 4" points={medPts} />
            <polyline fill="none" stroke="var(--ob-accent)" strokeWidth="2.25" points={avgPts} />
          </>
        )}
        {items.map((c, idx) => {
          const x = xFor(idx);
          const lbl = c.name.length > 13 ? `${c.name.slice(0, 11)}…` : c.name;
          return (
            <g key={c.columnId}>
              <circle cx={x} cy={yFor(c.avgHours)} r={4} fill="var(--ob-accent)">
                <title>{`${c.boardName} · ${c.name}: avg ${formatDurationHours(c.avgHours)}, med ${formatDurationHours(c.medianHours)}`}</title>
              </circle>
              <text x={x} y={height - 16} textAnchor="middle" fontSize="9.5" fill="var(--ob-ink-secondary)">
                {lbl}
              </text>
              <text x={x} y={height - 4} textAnchor="middle" fontSize="9" fontFamily="monospace" fill="var(--ob-ink-tertiary)">
                {formatDurationHours(c.avgHours)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function PriorityDonutSvg({
  items,
}: {
  items: OrgAnalyticsResult["bottlenecks"]["priorityBreakdown"];
}) {
  const total = items.reduce((s, i) => s + i.count, 0);
  const colors: Record<string, string> = {
    urgent: "#EF4444",
    high: "#F97316",
    medium: "#3B82F6",
    low: "#14B8A6",
    none: "#94A3B8",
  };
  const r = 36;
  const circ = 2 * Math.PI * r;
  let acc = 0;

  return (
    <div className="flex items-center gap-4">
      <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
        <svg viewBox="0 0 100 100" className="h-24 w-24 -rotate-90">
          <circle cx="50" cy="50" r={r} fill="none" stroke="var(--ob-surface-muted)" strokeWidth="12" />
          {total > 0 &&
            items.map((p) => {
              if (p.count === 0) return null;
              const seg = (p.count / total) * circ;
              const offset = -acc;
              acc += seg;
              return (
                <circle
                  key={p.priority}
                  cx="50"
                  cy="50"
                  r={r}
                  fill="none"
                  stroke={colors[p.priority]}
                  strokeWidth="12"
                  strokeDasharray={`${seg} ${circ - seg}`}
                  strokeDashoffset={offset}
                />
              );
            })}
        </svg>
        <span className="absolute font-mono text-sm font-semibold tabular-nums">{total}</span>
      </div>
      <div className="flex-1 space-y-1 text-xs">
        {items.map((p) => (
          <div key={p.priority} className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 capitalize">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: colors[p.priority] }} />
              {p.priority}
            </span>
            <span className="font-mono text-[var(--ob-ink-secondary)]">{p.count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
