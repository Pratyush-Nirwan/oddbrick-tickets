"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp, CheckSquare, GitBranch, Plus, Trash2, X } from "lucide-react";
import { Skeleton, SkeletonRegion, Surface } from "@/components/ui/skeleton";

interface DependencyItem {
  dependencyId: string;
  ticketId: string;
  key: string;
  title: string;
  columnId: string;
  columnName: string;
  isDone: boolean;
}

interface SubtaskItem {
  id: string;
  ticketId: string;
  title: string;
  completed: boolean;
  position: number;
}

export function TicketDependenciesSubtasks({
  ticketId,
  canMutate,
  csrfToken,
  onChanged,
}: {
  ticketId: string;
  canMutate: boolean;
  csrfToken: string;
  onChanged?: () => void;
}) {
  const [blockedBy, setBlockedBy] = useState<DependencyItem[]>([]);
  const [blocks, setBlocks] = useState<DependencyItem[]>([]);
  const [subtasks, setSubtasks] = useState<SubtaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [depDirection, setDepDirection] = useState<"blocked_by" | "blocks">("blocked_by");
  const [depKey, setDepKey] = useState("");
  const [depError, setDepError] = useState<string | null>(null);
  const [depBusy, setDepBusy] = useState(false);

  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  const [subtaskBusy, setSubtaskBusy] = useState(false);

  const headers = useCallback(() => {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (csrfToken) h["x-csrf-token"] = csrfToken;
    return h;
  }, [csrfToken]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [depRes, subRes] = await Promise.all([
        fetch(`/api/tickets/${ticketId}/dependencies`),
        fetch(`/api/tickets/${ticketId}/subtasks`),
      ]);
      const depData = await depRes.json();
      const subData = await subRes.json();
      if (!depRes.ok) throw new Error(depData.error || "Failed to load dependencies");
      if (!subRes.ok) throw new Error(subData.error || "Failed to load subtasks");
      setBlockedBy(Array.isArray(depData.blockedBy) ? depData.blockedBy : []);
      setBlocks(Array.isArray(depData.blocks) ? depData.blocks : []);
      setSubtasks(Array.isArray(subData.subtasks) ? subData.subtasks : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workflow items");
    } finally {
      setLoading(false);
    }
  }, [ticketId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleAddDependency = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!depKey.trim()) return;
    setDepError(null);
    setDepBusy(true);
    try {
      const res = await fetch(`/api/tickets/${ticketId}/dependencies`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          relatedTicketKey: depKey.trim(),
          direction: depDirection,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add dependency");
      setBlockedBy(data.blockedBy || []);
      setBlocks(data.blocks || []);
      setDepKey("");
      onChanged?.();
    } catch (err) {
      setDepError(err instanceof Error ? err.message : "Failed to add dependency");
    } finally {
      setDepBusy(false);
    }
  };

  const handleRemoveDependency = async (dependencyId: string) => {
    setDepError(null);
    setDepBusy(true);
    try {
      const res = await fetch(
        `/api/tickets/${ticketId}/dependencies?dependencyId=${encodeURIComponent(dependencyId)}`,
        {
          method: "DELETE",
          headers: headers(),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to remove dependency");
      setBlockedBy(data.blockedBy || []);
      setBlocks(data.blocks || []);
      onChanged?.();
    } catch (err) {
      setDepError(err instanceof Error ? err.message : "Failed to remove dependency");
    } finally {
      setDepBusy(false);
    }
  };

  const handleAddSubtask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubtaskTitle.trim()) return;
    setSubtaskBusy(true);
    try {
      const res = await fetch(`/api/tickets/${ticketId}/subtasks`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ title: newSubtaskTitle.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add subtask");
      setSubtasks((prev) => [...prev, data.subtask]);
      setNewSubtaskTitle("");
      onChanged?.();
    } catch (err) {
      setDepError(err instanceof Error ? err.message : "Failed to add subtask");
    } finally {
      setSubtaskBusy(false);
    }
  };

  const handleToggleSubtask = async (subtask: SubtaskItem) => {
    setSubtaskBusy(true);
    try {
      const res = await fetch(`/api/tickets/${ticketId}/subtasks/${subtask.id}`, {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify({ completed: !subtask.completed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update subtask");
      setSubtasks((prev) => prev.map((s) => (s.id === subtask.id ? data.subtask : s)));
      onChanged?.();
    } catch {
      // keep existing state
    } finally {
      setSubtaskBusy(false);
    }
  };

  const handleMoveSubtask = async (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= subtasks.length) return;
    const current = subtasks[index];
    const swap = subtasks[targetIdx];
    const nextList = [...subtasks];
    nextList[index] = { ...swap, position: index };
    nextList[targetIdx] = { ...current, position: targetIdx };
    setSubtasks(nextList);

    await Promise.all([
      fetch(`/api/tickets/${ticketId}/subtasks/${current.id}`, {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify({ position: targetIdx }),
      }),
      fetch(`/api/tickets/${ticketId}/subtasks/${swap.id}`, {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify({ position: index }),
      }),
    ]).catch(() => undefined);
  };

  const handleDeleteSubtask = async (subtaskId: string) => {
    setSubtaskBusy(true);
    try {
      const res = await fetch(`/api/tickets/${ticketId}/subtasks/${subtaskId}`, {
        method: "DELETE",
        headers: headers(),
      });
      if (!res.ok) return;
      setSubtasks((prev) => prev.filter((s) => s.id !== subtaskId));
      onChanged?.();
    } finally {
      setSubtaskBusy(false);
    }
  };

  const completedCount = subtasks.filter((s) => s.completed).length;

  return (
    <div className="space-y-4 border-t border-[var(--ob-border)] pt-4">
      {error && (
        <div className="rounded border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadAll}
            className="rounded border border-red-500/40 px-2 py-0.5 text-[11px] font-medium hover:bg-red-500/10"
          >
            Retry
          </button>
        </div>
      )}

      <SkeletonRegion
        isLoading={loading}
        hasData={!loading || Boolean(error)}
        skeleton={
          <Surface variant="card" className="space-y-2 rounded border border-[var(--ob-border)] p-3" aria-hidden="true">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-full" />
          </Surface>
        }
      >
        {/* Checklist Subtasks */}
        <div className="space-y-2" data-testid="ticket-subtasks-section">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--ob-ink)]">
              <CheckSquare className="h-3.5 w-3.5 text-[var(--ob-ink-secondary)]" />
              Subtasks
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[var(--ob-ink-secondary)]">
              {completedCount}/{subtasks.length}
            </span>
          </div>

          {subtasks.length === 0 ? (
            <p className="text-[11px] text-[var(--ob-ink-tertiary)]">
              No checklist subtasks yet.
            </p>
          ) : (
            <div className="space-y-1">
              {subtasks.map((sub, idx) => (
                <div
                  key={sub.id}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2.5 py-1.5 text-xs"
                >
                  <label className="flex flex-1 items-center gap-2 min-w-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sub.completed}
                      disabled={!canMutate || subtaskBusy}
                      onChange={() => handleToggleSubtask(sub)}
                    />
                    <span
                      className={`truncate ${
                        sub.completed
                          ? "line-through text-[var(--ob-ink-tertiary)]"
                          : "text-[var(--ob-ink)]"
                      }`}
                    >
                      {sub.title}
                    </span>
                  </label>
                  {canMutate && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveSubtask(idx, -1)}
                        aria-label="Move subtask up"
                        className="rounded p-1 text-[var(--ob-ink-tertiary)] hover:text-[var(--ob-ink)] disabled:opacity-30"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === subtasks.length - 1}
                        onClick={() => handleMoveSubtask(idx, 1)}
                        aria-label="Move subtask down"
                        className="rounded p-1 text-[var(--ob-ink-tertiary)] hover:text-[var(--ob-ink)] disabled:opacity-30"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={subtaskBusy}
                        onClick={() => handleDeleteSubtask(sub.id)}
                        aria-label="Delete subtask"
                        className="rounded p-1 text-[var(--ob-ink-tertiary)] hover:text-red-600"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {canMutate && (
            <form onSubmit={handleAddSubtask} className="flex items-center gap-1.5">
              <input
                type="text"
                value={newSubtaskTitle}
                onChange={(e) => setNewSubtaskTitle(e.target.value)}
                placeholder="Add subtask..."
                data-testid="add-subtask-input"
                className="flex-1 rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2.5 py-1 text-xs text-[var(--ob-ink)]"
              />
              <button
                type="submit"
                disabled={subtaskBusy || !newSubtaskTitle.trim()}
                data-testid="add-subtask-btn"
                className="inline-flex items-center gap-1 rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2.5 py-1 text-xs font-medium text-[var(--ob-ink)] hover:bg-[var(--ob-surface-muted)] disabled:opacity-40"
              >
                <Plus className="h-3 w-3" />
                Add
              </button>
            </form>
          )}
        </div>

        {/* Dependencies */}
        <div className="space-y-2 border-t border-[var(--ob-border)] pt-3" data-testid="ticket-dependencies-section">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ob-ink)]">
            <GitBranch className="h-3.5 w-3.5 text-[var(--ob-ink-secondary)]" />
            Dependencies
          </div>

          {depError && (
            <div className="rounded border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] text-red-600 dark:text-red-400">
              {depError}
            </div>
          )}

          {blockedBy.length === 0 && blocks.length === 0 ? (
            <p className="text-[11px] text-[var(--ob-ink-tertiary)]">
              No blocking or blocked-by relations.
            </p>
          ) : (
            <div className="space-y-2">
              {blockedBy.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ob-ink-tertiary)]">
                    Blocked by
                  </div>
                  {blockedBy.map((d) => (
                    <div
                      key={d.dependencyId}
                      className="flex items-center justify-between gap-2 rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${
                            d.isDone ? "bg-emerald-500" : "bg-amber-500"
                          }`}
                          title={d.columnName}
                        />
                        <span className="font-mono font-semibold text-[var(--ob-accent)] shrink-0">
                          {d.key}
                        </span>
                        <span className="truncate text-[var(--ob-ink)]">{d.title}</span>
                      </div>
                      {canMutate && (
                        <button
                          type="button"
                          onClick={() => handleRemoveDependency(d.dependencyId)}
                          aria-label={`Remove ${d.key}`}
                          className="rounded p-1 text-[var(--ob-ink-tertiary)] hover:text-red-600"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {blocks.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ob-ink-tertiary)]">
                    Blocks
                  </div>
                  {blocks.map((d) => (
                    <div
                      key={d.dependencyId}
                      className="flex items-center justify-between gap-2 rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-semibold text-[var(--ob-accent)] shrink-0">
                          {d.key}
                        </span>
                        <span className="truncate text-[var(--ob-ink)]">{d.title}</span>
                      </div>
                      {canMutate && (
                        <button
                          type="button"
                          onClick={() => handleRemoveDependency(d.dependencyId)}
                          aria-label={`Remove ${d.key}`}
                          className="rounded p-1 text-[var(--ob-ink-tertiary)] hover:text-red-600"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {canMutate && (
            <form onSubmit={handleAddDependency} className="flex items-center gap-1.5">
              <select
                value={depDirection}
                onChange={(e) =>
                  setDepDirection(e.target.value === "blocks" ? "blocks" : "blocked_by")
                }
                aria-label="Dependency relation"
                className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2 py-1 text-xs text-[var(--ob-ink)]"
              >
                <option value="blocked_by">Blocked by</option>
                <option value="blocks">Blocks</option>
              </select>
              <input
                type="text"
                value={depKey}
                onChange={(e) => setDepKey(e.target.value)}
                placeholder="Ticket key (e.g. CORE-12)"
                data-testid="add-dependency-input"
                className="flex-1 rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2.5 py-1 text-xs text-[var(--ob-ink)]"
              />
              <button
                type="submit"
                disabled={depBusy || !depKey.trim()}
                data-testid="add-dependency-btn"
                className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2.5 py-1 text-xs font-medium text-[var(--ob-ink)] hover:bg-[var(--ob-surface-muted)] disabled:opacity-40"
              >
                Link
              </button>
            </form>
          )}
        </div>
      </SkeletonRegion>
    </div>
  );
}
