"use client";

import React, { useCallback, useEffect, useState } from "react";
import { FileText, Plus, Repeat, Trash2, X } from "lucide-react";
import { Skeleton, SkeletonRegion, Surface } from "@/components/ui/skeleton";

export interface TicketTemplateItem {
  id: string;
  boardId: string;
  name: string;
  titleTemplate: string;
  descriptionTemplate: string;
  priority: "urgent" | "high" | "medium" | "low" | "none";
  labels: string[];
  subtasks: Array<{ title: string }>;
}

interface RecurringTicketItem {
  id: string;
  boardId: string;
  name: string;
  title: string;
  cadence: "daily" | "weekly" | "monthly";
  intervalValue: number;
  enabled: boolean;
  nextRunAt: string;
}

export function BoardTemplatesRecurringModal({
  open,
  boardId,
  canMutate,
  csrfToken,
  onClose,
  onTemplatesChanged,
}: {
  open: boolean;
  boardId: string;
  canMutate: boolean;
  csrfToken: string;
  onClose: () => void;
  onTemplatesChanged?: () => void;
}) {
  const [tab, setTab] = useState<"templates" | "recurring">("templates");
  const [templates, setTemplates] = useState<TicketTemplateItem[]>([]);
  const [schedules, setSchedules] = useState<RecurringTicketItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [tplName, setTplName] = useState("");
  const [tplTitle, setTplTitle] = useState("");
  const [tplDesc, setTplDesc] = useState("");
  const [tplPriority, setTplPriority] = useState<TicketTemplateItem["priority"]>("medium");

  const [recName, setRecName] = useState("");
  const [recTitle, setRecTitle] = useState("");
  const [recCadence, setRecCadence] = useState<"daily" | "weekly" | "monthly">("weekly");
  const [recInterval, setRecInterval] = useState(1);

  const headers = useCallback(() => {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (csrfToken) h["x-csrf-token"] = csrfToken;
    return h;
  }, [csrfToken]);

  const loadAll = useCallback(async () => {
    if (!boardId) return;
    setLoading(true);
    setError(null);
    try {
      const [tRes, rRes] = await Promise.all([
        fetch(`/api/boards/${boardId}/templates`),
        fetch(`/api/boards/${boardId}/recurring`),
      ]);
      const tData = await tRes.json();
      const rData = await rRes.json();
      if (!tRes.ok) throw new Error(tData.error || "Failed to load templates");
      if (!rRes.ok) throw new Error(rData.error || "Failed to load recurring schedules");
      setTemplates(Array.isArray(tData.templates) ? tData.templates : []);
      setSchedules(Array.isArray(rData.schedules) ? rData.schedules : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load templates");
    } finally {
      setLoading(false);
    }
  }, [boardId]);

  useEffect(() => {
    if (open) loadAll();
  }, [open, loadAll]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/boards/${boardId}/templates`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          name: tplName.trim(),
          titleTemplate: tplTitle.trim(),
          descriptionTemplate: tplDesc,
          priority: tplPriority,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create template");
      setTplName("");
      setTplTitle("");
      setTplDesc("");
      await loadAll();
      onTemplatesChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create template");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTemplate = async (templateId: string) => {
    setBusy(true);
    try {
      await fetch(`/api/boards/${boardId}/templates?templateId=${encodeURIComponent(templateId)}`, {
        method: "DELETE",
        headers: headers(),
      });
      await loadAll();
      onTemplatesChanged?.();
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRecurring = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recName.trim() || !recTitle.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/boards/${boardId}/recurring`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          name: recName.trim(),
          title: recTitle.trim(),
          cadence: recCadence,
          intervalValue: recInterval,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create schedule");
      setRecName("");
      setRecTitle("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create schedule");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRecurring = async (item: RecurringTicketItem) => {
    setBusy(true);
    try {
      await fetch(`/api/boards/${boardId}/recurring`, {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify({ recurringId: item.id, enabled: !item.enabled }),
      });
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRecurring = async (recurringId: string) => {
    setBusy(true);
    try {
      await fetch(`/api/boards/${boardId}/recurring?recurringId=${encodeURIComponent(recurringId)}`, {
        method: "DELETE",
        headers: headers(),
      });
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ticket templates and recurring schedules"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="w-full max-w-2xl max-h-[86vh] flex flex-col rounded-lg border border-[var(--pw-border)] bg-[var(--pw-surface)] shadow-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--pw-border)] px-5 py-3.5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setTab("templates")}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-semibold ${
                tab === "templates"
                  ? "bg-[var(--pw-accent)] text-white"
                  : "text-[var(--pw-ink-secondary)] hover:bg-[var(--pw-surface-muted)]"
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              Templates
            </button>
            <button
              type="button"
              onClick={() => setTab("recurring")}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-semibold ${
                tab === "recurring"
                  ? "bg-[var(--pw-accent)] text-white"
                  : "text-[var(--pw-ink-secondary)] hover:bg-[var(--pw-surface-muted)]"
              }`}
            >
              <Repeat className="h-3.5 w-3.5" />
              Recurring
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close templates dialog"
            className="rounded p-1 text-[var(--pw-ink-secondary)] hover:bg-[var(--pw-surface-muted)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {error && (
            <div className="rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
              <span>{error}</span>
              <button
                type="button"
                onClick={loadAll}
                className="rounded border border-red-500/40 px-2 py-0.5 text-[11px] font-medium"
              >
                Retry
              </button>
            </div>
          )}

          <SkeletonRegion
            isLoading={loading}
            hasData={!loading || Boolean(error)}
            skeleton={
              <Surface variant="card" className="space-y-2 rounded border border-[var(--pw-border)] p-4" aria-hidden="true">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-12 w-full" />
              </Surface>
            }
          >
            {tab === "templates" ? (
              <div className="space-y-4">
                {canMutate && (
                  <form
                    onSubmit={handleCreateTemplate}
                    className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] p-3 space-y-2.5"
                  >
                    <div className="font-semibold text-[var(--pw-ink)]">New Ticket Template</div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        required
                        value={tplName}
                        onChange={(e) => setTplName(e.target.value)}
                        placeholder="Template name (e.g. Bug Report)"
                        className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-2.5 py-1.5 text-xs text-[var(--pw-ink)]"
                      />
                      <input
                        type="text"
                        value={tplTitle}
                        onChange={(e) => setTplTitle(e.target.value)}
                        placeholder="Default title prefix"
                        className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-2.5 py-1.5 text-xs text-[var(--pw-ink)]"
                      />
                      <select
                        value={tplPriority}
                        onChange={(e) =>
                          setTplPriority(e.target.value as TicketTemplateItem["priority"])
                        }
                        aria-label="Template priority"
                        className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-2 py-1.5 text-xs text-[var(--pw-ink)]"
                      >
                        <option value="urgent">Urgent</option>
                        <option value="high">High</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low</option>
                        <option value="none">None</option>
                      </select>
                    </div>
                    <textarea
                      rows={3}
                      value={tplDesc}
                      onChange={(e) => setTplDesc(e.target.value)}
                      placeholder="Markdown template body..."
                      className="w-full rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] p-2 font-mono text-xs text-[var(--pw-ink)]"
                    />
                    <button
                      type="submit"
                      disabled={busy || !tplName.trim()}
                      className="inline-flex items-center gap-1 rounded bg-[var(--pw-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--pw-accent-hover)] disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Save Template
                    </button>
                  </form>
                )}

                {templates.length === 0 ? (
                  <div className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] p-6 text-center text-[var(--pw-ink-secondary)]">
                    No ticket templates on this board yet.
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--pw-border)] rounded border border-[var(--pw-border)] bg-[var(--pw-bg)]">
                    {templates.map((t) => (
                      <div key={t.id} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                        <div className="min-w-0">
                          <div className="font-semibold text-[var(--pw-ink)]">{t.name}</div>
                          <div className="text-[11px] text-[var(--pw-ink-secondary)] truncate">
                            Priority: {t.priority}
                            {t.titleTemplate ? ` · Title: ${t.titleTemplate}` : ""}
                          </div>
                        </div>
                        {canMutate && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteTemplate(t.id)}
                            aria-label={`Delete ${t.name}`}
                            className="rounded p-1 text-[var(--pw-ink-tertiary)] hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {canMutate && (
                  <form
                    onSubmit={handleCreateRecurring}
                    className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] p-3 space-y-2.5"
                  >
                    <div className="font-semibold text-[var(--pw-ink)]">New Recurring Ticket</div>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <input
                        type="text"
                        required
                        value={recName}
                        onChange={(e) => setRecName(e.target.value)}
                        placeholder="Schedule name"
                        className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-2.5 py-1.5 text-xs text-[var(--pw-ink)]"
                      />
                      <input
                        type="text"
                        required
                        value={recTitle}
                        onChange={(e) => setRecTitle(e.target.value)}
                        placeholder="Generated ticket title"
                        className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-2.5 py-1.5 text-xs text-[var(--pw-ink)]"
                      />
                      <select
                        value={recCadence}
                        onChange={(e) =>
                          setRecCadence(e.target.value as "daily" | "weekly" | "monthly")
                        }
                        aria-label="Cadence"
                        className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-2 py-1.5 text-xs text-[var(--pw-ink)]"
                      >
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                        <option value="monthly">Monthly</option>
                      </select>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={recInterval}
                        onChange={(e) => setRecInterval(Math.max(1, Number(e.target.value) || 1))}
                        aria-label="Interval"
                        className="rounded border border-[var(--pw-border)] bg-[var(--pw-surface)] px-2 py-1.5 text-xs tabular-nums text-[var(--pw-ink)]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy || !recName.trim() || !recTitle.trim()}
                      className="inline-flex items-center gap-1 rounded bg-[var(--pw-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--pw-accent-hover)] disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Schedule
                    </button>
                  </form>
                )}

                {schedules.length === 0 ? (
                  <div className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] p-6 text-center text-[var(--pw-ink-secondary)]">
                    No recurring ticket schedules on this board yet.
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--pw-border)] rounded border border-[var(--pw-border)] bg-[var(--pw-bg)]">
                    {schedules.map((s) => (
                      <div key={s.id} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                        <div className="min-w-0">
                          <div className="font-semibold text-[var(--pw-ink)]">{s.name}</div>
                          <div className="text-[11px] text-[var(--pw-ink-secondary)] truncate">
                            {s.title} · Every {s.intervalValue} ({s.cadence}) · Next{" "}
                            {new Date(s.nextRunAt).toISOString().slice(0, 10)}
                          </div>
                        </div>
                        {canMutate && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleToggleRecurring(s)}
                              className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                                s.enabled
                                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                  : "border-[var(--pw-border)] text-[var(--pw-ink-secondary)]"
                              }`}
                            >
                              {s.enabled ? "Enabled" : "Paused"}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRecurring(s.id)}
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
                )}
              </div>
            )}
          </SkeletonRegion>
        </div>
      </div>
    </div>
  );
}
