"use client";

import React, { useState } from "react";
import { Archive, CheckSquare, X } from "lucide-react";
import type { ColumnItem, TeamMemberItem } from "./workspace/types";
import type { SprintItem } from "./BoardSprintsPanel";

export function BulkActionBar({
  boardId,
  selectedIds,
  columns,
  members,
  sprints,
  csrfToken,
  onClear,
  onCompleted,
}: {
  boardId: string;
  selectedIds: string[];
  columns: ColumnItem[];
  members: TeamMemberItem[];
  sprints: SprintItem[];
  csrfToken: string;
  onClear: () => void;
  onCompleted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [labelInput, setLabelInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (selectedIds.length === 0) return null;

  const runBulk = async (action: string, payload: Record<string, unknown> = {}) => {
    setBusy(true);
    setError(null);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (csrfToken) headers["x-csrf-token"] = csrfToken;

      const res = await fetch(`/api/boards/${boardId}/tickets/bulk`, {
        method: "POST",
        headers,
        body: JSON.stringify({ ticketIds: selectedIds, action, ...payload }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Bulk action failed");
      onClear();
      onCompleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk action failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="bulk-action-bar"
      className="fixed bottom-4 left-1/2 z-40 -translate-x-1/2 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--pw-border)] bg-[var(--pw-surface)] px-3.5 py-2.5 shadow-xl text-xs max-w-[95vw]"
    >
      <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--pw-ink)] tabular-nums">
        <CheckSquare className="h-3.5 w-3.5 text-[var(--pw-accent)]" />
        {selectedIds.length} selected
      </span>

      <select
        aria-label="Bulk move column"
        disabled={busy}
        defaultValue=""
        onChange={(e) => {
          if (e.target.value) void runBulk("move", { columnId: e.target.value });
        }}
        className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-2 py-1 text-xs text-[var(--pw-ink)]"
      >
        <option value="" disabled>
          Move to…
        </option>
        {columns.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>

      <select
        aria-label="Bulk assign"
        disabled={busy}
        defaultValue=""
        onChange={(e) => {
          if (e.target.value !== "") {
            void runBulk("assign", {
              assigneeId: e.target.value === "__unassigned__" ? null : e.target.value,
            });
          }
        }}
        className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-2 py-1 text-xs text-[var(--pw-ink)]"
      >
        <option value="" disabled>
          Assign…
        </option>
        <option value="__unassigned__">Unassigned</option>
        {members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>

      <select
        aria-label="Bulk priority"
        disabled={busy}
        defaultValue=""
        onChange={(e) => {
          if (e.target.value) void runBulk("priority", { priority: e.target.value });
        }}
        className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-2 py-1 text-xs text-[var(--pw-ink)]"
      >
        <option value="" disabled>
          Priority…
        </option>
        <option value="urgent">Urgent</option>
        <option value="high">High</option>
        <option value="medium">Medium</option>
        <option value="low">Low</option>
        <option value="none">None</option>
      </select>

      {sprints.length > 0 && (
        <select
          aria-label="Bulk sprint"
          disabled={busy}
          defaultValue=""
          onChange={(e) => {
            if (e.target.value !== "") {
              void runBulk("sprint", {
                sprintId: e.target.value === "__backlog__" ? null : e.target.value,
              });
            }
          }}
          className="rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-2 py-1 text-xs text-[var(--pw-ink)]"
        >
          <option value="" disabled>
            Sprint…
          </option>
          <option value="__backlog__">Backlog</option>
          {sprints.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (labelInput.trim()) void runBulk("label", { label: labelInput.trim() });
        }}
        className="flex items-center gap-1"
      >
        <input
          type="text"
          value={labelInput}
          onChange={(e) => setLabelInput(e.target.value)}
          placeholder="+ Label"
          className="w-20 rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-2 py-1 text-xs text-[var(--pw-ink)]"
        />
      </form>

      <button
        type="button"
        disabled={busy}
        onClick={() => void runBulk("archive")}
        className="inline-flex items-center gap-1 rounded border border-red-500/40 bg-red-500/10 px-2 py-1 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-500/20 disabled:opacity-50"
      >
        <Archive className="h-3 w-3" />
        Archive
      </button>

      <button
        type="button"
        onClick={onClear}
        aria-label="Clear selection"
        className="rounded p-1 text-[var(--pw-ink-secondary)] hover:bg-[var(--pw-surface-muted)]"
      >
        <X className="h-3.5 w-3.5" />
      </button>

      {error && (
        <span className="w-full text-[11px] text-red-600 dark:text-red-400">{error}</span>
      )}
    </div>
  );
}
