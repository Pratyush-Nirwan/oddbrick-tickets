"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Calendar, CheckCircle2, Play, Plus, Trash2, TrendingDown, X } from "lucide-react";
import { Skeleton, SkeletonRegion, Surface } from "@/components/ui/skeleton";

export interface SprintItem {
  id: string;
  boardId: string;
  name: string;
  goal: string;
  status: "upcoming" | "active" | "completed";
  startDate: string | null;
  endDate: string | null;
  totalTickets: number;
  completedTickets: number;
}

interface BurndownPoint {
  day: string;
  idealRemaining: number;
  actualRemaining: number;
}

interface VelocityPoint {
  sprintId: string;
  name: string;
  completedTickets: number;
  totalTickets: number;
}

export function BoardSprintsModal({
  open,
  boardId,
  canMutate,
  csrfToken,
  onClose,
  onSprintsChanged,
}: {
  open: boolean;
  boardId: string;
  canMutate: boolean;
  csrfToken: string;
  onClose: () => void;
  onSprintsChanged: () => void;
}) {
  const [sprints, setSprints] = useState<SprintItem[]>([]);
  const [burndown, setBurndown] = useState<BurndownPoint[]>([]);
  const [velocity, setVelocity] = useState<VelocityPoint[]>([]);
  const [selectedSprint, setSelectedSprint] = useState<SprintItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [newName, setNewName] = useState("");
  const [newGoal, setNewGoal] = useState("");
  const [newStart, setNewStart] = useState("");
  const [newEnd, setNewEnd] = useState("");

  const headers = useCallback(() => {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (csrfToken) h["x-csrf-token"] = csrfToken;
    return h;
  }, [csrfToken]);

  const loadData = useCallback(
    async (sprintId?: string) => {
      if (!boardId) return;
      setLoading(true);
      setError(null);
      try {
        const [sRes, mRes] = await Promise.all([
          fetch(`/api/boards/${boardId}/sprints`),
          fetch(
            `/api/boards/${boardId}/sprints/metrics${
              sprintId ? `?sprintId=${encodeURIComponent(sprintId)}` : ""
            }`
          ),
        ]);
        const sData = await sRes.json();
        const mData = await mRes.json();
        if (!sRes.ok) throw new Error(sData.error || "Failed to load sprints");
        if (!mRes.ok) throw new Error(mData.error || "Failed to load sprint metrics");
        setSprints(Array.isArray(sData.sprints) ? sData.sprints : []);
        setSelectedSprint(mData.selectedSprint || null);
        setBurndown(Array.isArray(mData.burndown) ? mData.burndown : []);
        setVelocity(Array.isArray(mData.velocity) ? mData.velocity : []);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load sprints");
      } finally {
        setLoading(false);
      }
    },
    [boardId]
  );

  useEffect(() => {
    if (open) {
      loadData();
    }
  }, [open, loadData]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/boards/${boardId}/sprints`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          name: newName.trim(),
          goal: newGoal.trim(),
          startDate: newStart ? new Date(newStart).toISOString() : null,
          endDate: newEnd ? new Date(newEnd).toISOString() : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create sprint");
      setNewName("");
      setNewGoal("");
      setNewStart("");
      setNewEnd("");
      await loadData(data.sprint?.id);
      onSprintsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create sprint");
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async (sprintId: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/sprints/${sprintId}`, {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify({ status: "active" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to start sprint");
      await loadData(sprintId);
      onSprintsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start sprint");
    } finally {
      setBusy(false);
    }
  };

  const handleComplete = async (sprintId: string) => {
    const nextUpcoming = sprints.find((s) => s.status === "upcoming" && s.id !== sprintId);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/sprints/${sprintId}/complete`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          rolloverTargetSprintId: nextUpcoming ? nextUpcoming.id : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to complete sprint");
      await loadData();
      onSprintsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to complete sprint");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (sprintId: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/sprints/${sprintId}`, {
        method: "DELETE",
        headers: headers(),
      });
      if (!res.ok) return;
      await loadData();
      onSprintsChanged();
    } finally {
      setBusy(false);
    }
  };

  // Burndown SVG dimensions
  const maxBurn = Math.max(
    1,
    ...burndown.map((p) => Math.max(p.idealRemaining, p.actualRemaining))
  );
  const svgW = 460;
  const svgH = 140;
  const pad = 16;
  const toPoint = (idx: number, val: number) => {
    const x =
      burndown.length <= 1
        ? pad
        : pad + (idx / (burndown.length - 1)) * (svgW - pad * 2);
    const y = svgH - pad - (val / maxBurn) * (svgH - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sprints and cycles"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-lg border border-[var(--pw-border)] bg-[var(--pw-surface)] shadow-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--pw-border)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-[var(--pw-accent)]" />
            <h2 className="text-sm font-bold text-[var(--pw-ink)]">Sprints & Cycles</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sprints dialog"
            className="rounded p-1 text-[var(--pw-ink-secondary)] hover:bg-[var(--pw-surface-muted)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {error && (
            <div className="rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => loadData()}
                className="rounded border border-red-500/40 px-2 py-0.5 text-[11px] font-medium"
              >
                Retry
              </button>
            </div>
          )}

          {canMutate && (
            <form
              onSubmit={handleCreate}
              className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] p-3 space-y-2.5"
            >
              <div className="font-semibold text-[var(--pw-ink)]">Create Sprint</div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Sprint name (e.g. Sprint 14)"
                  data-testid="sprint-name-input"
                  className="sm:col-span-2 rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-2.5 py-1.5 text-xs text-[var(--pw-ink)]"
                />
                <input
                  type="date"
                  value={newStart}
                  onChange={(e) => setNewStart(e.target.value)}
                  aria-label="Start date"
                  className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-2 py-1.5 text-xs text-[var(--pw-ink)]"
                />
                <input
                  type="date"
                  value={newEnd}
                  onChange={(e) => setNewEnd(e.target.value)}
                  aria-label="End date"
                  className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-2 py-1.5 text-xs text-[var(--pw-ink)]"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newGoal}
                  onChange={(e) => setNewGoal(e.target.value)}
                  placeholder="Sprint goal (optional)"
                  className="flex-1 rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-2.5 py-1.5 text-xs text-[var(--pw-ink)]"
                />
                <button
                  type="submit"
                  disabled={busy || !newName.trim()}
                  data-testid="create-sprint-btn"
                  className="inline-flex items-center gap-1 rounded bg-[var(--pw-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--pw-accent-hover)] disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Create
                </button>
              </div>
            </form>
          )}

          <SkeletonRegion
            isLoading={loading}
            hasData={!loading || Boolean(error)}
            skeleton={
              <Surface variant="card" className="space-y-3 rounded border border-[var(--pw-border)] p-4" aria-hidden="true">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-24 w-full" />
              </Surface>
            }
          >
            {sprints.length === 0 ? (
              <div className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] p-6 text-center text-[var(--pw-ink-secondary)]">
                No sprints created for this board yet.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="divide-y divide-[var(--pw-border)] rounded border border-[var(--pw-border)] bg-[var(--pw-bg)]">
                  {sprints.map((s) => (
                    <div
                      key={s.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              s.status === "active"
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : s.status === "completed"
                                ? "bg-[var(--pw-surface-muted)] text-[var(--pw-ink-secondary)]"
                                : "bg-sky-500/15 text-sky-700 dark:text-sky-300"
                            }`}
                          >
                            {s.status}
                          </span>
                          <button
                            type="button"
                            onClick={() => loadData(s.id)}
                            className="font-semibold text-[var(--pw-ink)] hover:underline"
                          >
                            {s.name}
                          </button>
                          <span className="font-mono text-[11px] tabular-nums text-[var(--pw-ink-secondary)]">
                            {s.completedTickets}/{s.totalTickets} done
                          </span>
                        </div>
                        {s.goal && (
                          <p className="text-[11px] text-[var(--pw-ink-secondary)] truncate">
                            {s.goal}
                          </p>
                        )}
                      </div>

                      {canMutate && (
                        <div className="flex items-center gap-1.5">
                          {s.status === "upcoming" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleActivate(s.id)}
                              className="inline-flex items-center gap-1 rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-2 py-1 text-[11px] font-medium text-[var(--pw-ink)] hover:bg-[var(--pw-surface-muted)]"
                            >
                              <Play className="h-3 w-3" />
                              Start
                            </button>
                          )}
                          {s.status === "active" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleComplete(s.id)}
                              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              Complete
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDelete(s.id)}
                            aria-label={`Delete ${s.name}`}
                            className="rounded p-1 text-[var(--pw-ink-tertiary)] hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {selectedSprint && burndown.length > 0 && (
                  <div className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--pw-ink)]">
                        <TrendingDown className="h-3.5 w-3.5 text-[var(--pw-accent)]" />
                        Burndown — {selectedSprint.name}
                      </span>
                      <div className="flex items-center gap-3 text-[10px] text-[var(--pw-ink-secondary)]">
                        <span>Dashed: Ideal</span>
                        <span className="text-[var(--pw-accent)] font-semibold">Solid: Remaining</span>
                      </div>
                    </div>
                    <svg
                      viewBox={`0 0 ${svgW} ${svgH}`}
                      className="w-full h-32 overflow-visible"
                      role="img"
                      aria-label="Sprint burndown chart"
                    >
                      <polyline
                        fill="none"
                        stroke="currentColor"
                        strokeOpacity="0.3"
                        strokeDasharray="4 4"
                        strokeWidth="1.5"
                        points={burndown.map((p, i) => toPoint(i, p.idealRemaining)).join(" ")}
                      />
                      <polyline
                        fill="none"
                        stroke="var(--pw-accent)"
                        strokeWidth="2"
                        points={burndown.map((p, i) => toPoint(i, p.actualRemaining)).join(" ")}
                      />
                    </svg>
                  </div>
                )}

                {velocity.length > 0 && (
                  <div className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] p-3.5 space-y-2">
                    <div className="font-semibold text-[var(--pw-ink)]">
                      Completed Sprint Velocity
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {velocity.map((v) => (
                        <div
                          key={v.sprintId}
                          className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] p-2"
                        >
                          <div className="truncate text-[11px] font-medium text-[var(--pw-ink)]">
                            {v.name}
                          </div>
                          <div className="font-mono text-sm font-bold tabular-nums text-[var(--pw-accent)]">
                            {v.completedTickets}
                            <span className="text-[10px] font-normal text-[var(--pw-ink-secondary)]">
                              /{v.totalTickets}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </SkeletonRegion>
        </div>
      </div>
    </div>
  );
}
