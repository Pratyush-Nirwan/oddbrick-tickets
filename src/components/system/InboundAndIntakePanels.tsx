"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Copy, GitPullRequest, Inbox, Plus, Trash2 } from "lucide-react";
import { Skeleton, SkeletonRegion, Surface } from "@/components/ui/skeleton";

interface BoardOption {
  id: string;
  name: string;
}

interface ColumnOption {
  id: string;
  boardId: string;
  name: string;
}

interface InboundHookItem {
  id: string;
  boardId: string;
  provider: "github" | "gitlab";
  name: string;
  autoTransition: boolean;
  enabled: boolean;
}

interface IntakeFormItem {
  id: string;
  boardId: string;
  columnId: string;
  slug: string;
  title: string;
  enabled: boolean;
}

export function InboundAndIntakePanels({
  csrfToken,
  showToast,
}: {
  csrfToken: string;
  showToast: (m: string, t?: "success" | "error") => void;
}) {
  const [hooks, setHooks] = useState<InboundHookItem[]>([]);
  const [forms, setForms] = useState<IntakeFormItem[]>([]);
  const [boards, setBoards] = useState<BoardOption[]>([]);
  const [columns, setColumns] = useState<ColumnOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [hookProvider, setHookProvider] = useState<"github" | "gitlab">("github");
  const [hookName, setHookName] = useState("");
  const [hookBoardId, setHookBoardId] = useState("");
  const [hookAutoTransition, setHookAutoTransition] = useState(false);
  const [hookReviewCol, setHookReviewCol] = useState("");
  const [hookDoneCol, setHookDoneCol] = useState("");
  const [revealedSecret, setRevealedSecret] = useState<{ url: string; secret: string } | null>(null);

  const [formTitle, setFormTitle] = useState("");
  const [formSlug, setFormSlug] = useState("");
  const [formBoardId, setFormBoardId] = useState("");
  const [formColumnId, setFormColumnId] = useState("");
  const [revealedIntake, setRevealedIntake] = useState<{ url: string; token: string } | null>(null);

  const headers = useCallback(() => {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (csrfToken) h["x-csrf-token"] = csrfToken;
    return h;
  }, [csrfToken]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [hRes, fRes] = await Promise.all([
        fetch("/api/system/integrations/inbound"),
        fetch("/api/system/intake-forms"),
      ]);
      const hData = await hRes.json();
      const fData = await fRes.json();
      if (!hRes.ok) throw new Error(hData.error || "Failed to load inbound webhooks");
      if (!fRes.ok) throw new Error(fData.error || "Failed to load intake forms");

      setHooks(Array.isArray(hData.webhooks) ? hData.webhooks : []);
      setForms(Array.isArray(fData.forms) ? fData.forms : []);
      const bList: BoardOption[] = Array.isArray(hData.boards) ? hData.boards : [];
      const cList: ColumnOption[] = Array.isArray(hData.columns) ? hData.columns : [];
      setBoards(bList);
      setColumns(cList);
      if (bList.length > 0) {
        setHookBoardId((prev) => prev || bList[0].id);
        setFormBoardId((prev) => prev || bList[0].id);
        const firstCol = cList.find((c) => c.boardId === bList[0].id);
        if (firstCol) setFormColumnId((prev) => prev || firstCol.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load integration panels");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCreateHook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hookName.trim() || !hookBoardId) return;
    try {
      const res = await fetch("/api/system/integrations/inbound", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          provider: hookProvider,
          name: hookName.trim(),
          boardId: hookBoardId,
          autoTransition: hookAutoTransition,
          reviewColumnId: hookReviewCol || null,
          doneColumnId: hookDoneCol || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create webhook");
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      setRevealedSecret({
        url: `${origin}/api/webhooks/inbound/${hookProvider}?webhookId=${data.webhook.id}`,
        secret: data.signingSecret,
      });
      setHookName("");
      showToast("Inbound webhook created");
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create webhook", "error");
    }
  };

  const handleCreateForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim() || !formSlug.trim() || !formBoardId || !formColumnId) return;
    try {
      const res = await fetch("/api/system/intake-forms", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          title: formTitle.trim(),
          slug: formSlug.trim(),
          boardId: formBoardId,
          columnId: formColumnId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create intake form");
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      setRevealedIntake({
        url: `${origin}/intake/${data.form.slug}`,
        token: data.intakeToken,
      });
      setFormTitle("");
      setFormSlug("");
      showToast("Intake form created");
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create intake form", "error");
    }
  };

  const hookCols = columns.filter((c) => c.boardId === hookBoardId);
  const formCols = columns.filter((c) => c.boardId === formBoardId);

  return (
    <div className="space-y-6 pt-4 border-t border-[var(--ob-border)] text-xs">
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
          <Surface variant="card" className="space-y-3 rounded border border-[var(--ob-border)] p-4" aria-hidden="true">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-16 w-full" />
          </Surface>
        }
      >
        {/* Inbound GitHub / GitLab Webhooks */}
        <div className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <GitPullRequest className="h-4 w-4 text-[var(--ob-accent)]" />
            <div>
              <h3 className="font-semibold text-[var(--ob-ink)]">Inbound GitHub & GitLab Webhooks</h3>
              <p className="text-[11px] text-[var(--ob-ink-secondary)]">
                Auto-link commits, PRs, and MRs mentioning a ticket key, with optional column transitions.
              </p>
            </div>
          </div>

          {revealedSecret && (
            <div className="rounded border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-1.5 text-[11px]">
              <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                Save this webhook URL & signing secret now (shown once):
              </div>
              <div className="font-mono break-all text-[var(--ob-ink)]">URL: {revealedSecret.url}</div>
              <div className="flex items-center gap-2 font-mono text-[var(--ob-ink)]">
                <span>Secret: {revealedSecret.secret}</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(revealedSecret.secret);
                    showToast("Signing secret copied");
                  }}
                  className="rounded p-1 hover:bg-black/10"
                  aria-label="Copy signing secret"
                >
                  <Copy className="h-3 w-3" />
                </button>
              </div>
            </div>
          )}

          <form onSubmit={handleCreateHook} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <select
              value={hookProvider}
              onChange={(e) => setHookProvider(e.target.value === "gitlab" ? "gitlab" : "github")}
              aria-label="Webhook provider"
              className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2 py-1.5 text-xs"
            >
              <option value="github">GitHub</option>
              <option value="gitlab">GitLab</option>
            </select>
            <input
              type="text"
              value={hookName}
              onChange={(e) => setHookName(e.target.value)}
              placeholder="Repo / webhook name"
              className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2.5 py-1.5 text-xs"
            />
            <select
              value={hookBoardId}
              onChange={(e) => setHookBoardId(e.target.value)}
              aria-label="Target board"
              className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2 py-1.5 text-xs"
            >
              {boards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={!hookName.trim() || !hookBoardId}
              className="inline-flex items-center justify-center gap-1 rounded bg-[var(--ob-accent)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Webhook
            </button>

            <label className="sm:col-span-4 flex flex-wrap items-center gap-3 text-[11px] text-[var(--ob-ink-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={hookAutoTransition}
                  onChange={(e) => setHookAutoTransition(e.target.checked)}
                />
                Auto-transition on PR/MR open & merge
              </span>
              {hookAutoTransition && (
                <>
                  <select
                    value={hookReviewCol}
                    onChange={(e) => setHookReviewCol(e.target.value)}
                    aria-label="Review column"
                    className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2 py-1 text-xs"
                  >
                    <option value="">Review column (optional)</option>
                    {hookCols.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={hookDoneCol}
                    onChange={(e) => setHookDoneCol(e.target.value)}
                    aria-label="Done column"
                    className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2 py-1 text-xs"
                  >
                    <option value="">Done column (optional)</option>
                    {hookCols.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </label>
          </form>

          {hooks.length === 0 ? (
            <p className="text-[11px] text-[var(--ob-ink-tertiary)]">
              No inbound Git webhooks configured yet.
            </p>
          ) : (
            <div className="divide-y divide-[var(--ob-border)] rounded border border-[var(--ob-border)] bg-[var(--ob-bg)]">
              {hooks.map((h) => (
                <div key={h.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div>
                    <span className="font-semibold text-[var(--ob-ink)]">{h.name}</span>{" "}
                    <span className="rounded border border-[var(--ob-border)] px-1.5 py-0.5 font-mono text-[10px] uppercase">
                      {h.provider}
                    </span>
                    {h.autoTransition && (
                      <span className="ml-1.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                        Auto-transition
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch(`/api/system/integrations/inbound?id=${encodeURIComponent(h.id)}`, {
                        method: "DELETE",
                        headers: headers(),
                      });
                      await loadAll();
                    }}
                    aria-label={`Delete ${h.name}`}
                    className="rounded p-1 text-[var(--ob-ink-tertiary)] hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Public Intake Forms & Email Bridge */}
        <div className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Inbox className="h-4 w-4 text-[var(--ob-accent)]" />
            <div>
              <h3 className="font-semibold text-[var(--ob-ink)]">Public Intake Forms & Email Bridge</h3>
              <p className="text-[11px] text-[var(--ob-ink-secondary)]">
                Accept external bug reports at <code className="font-mono">/intake/&lt;slug&gt;</code> or via <code className="font-mono">POST /api/intake/email</code>.
              </p>
            </div>
          </div>

          {revealedIntake && (
            <div className="rounded border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-1.5 text-[11px]">
              <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                Save this intake token now (shown once):
              </div>
              <div className="font-mono break-all text-[var(--ob-ink)]">Form URL: {revealedIntake.url}</div>
              <div className="flex items-center gap-2 font-mono text-[var(--ob-ink)]">
                <span>Token: {revealedIntake.token}</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(revealedIntake.token);
                    showToast("Intake token copied");
                  }}
                  className="rounded p-1 hover:bg-black/10"
                  aria-label="Copy intake token"
                >
                  <Copy className="h-3 w-3" />
                </button>
              </div>
            </div>
          )}

          <form onSubmit={handleCreateForm} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
            <input
              type="text"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              placeholder="Form title"
              className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              value={formSlug}
              onChange={(e) => setFormSlug(e.target.value)}
              placeholder="slug (e.g. support)"
              className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2.5 py-1.5 font-mono text-xs"
            />
            <select
              value={formBoardId}
              onChange={(e) => {
                const bId = e.target.value;
                setFormBoardId(bId);
                const first = columns.find((c) => c.boardId === bId);
                setFormColumnId(first?.id || "");
              }}
              aria-label="Intake board"
              className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2 py-1.5 text-xs"
            >
              {boards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <select
              value={formColumnId}
              onChange={(e) => setFormColumnId(e.target.value)}
              aria-label="Intake column"
              className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-2 py-1.5 text-xs"
            >
              {formCols.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={!formTitle.trim() || !formSlug.trim() || !formBoardId || !formColumnId}
              className="inline-flex items-center justify-center gap-1 rounded bg-[var(--ob-accent)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Create Form
            </button>
          </form>

          {forms.length === 0 ? (
            <p className="text-[11px] text-[var(--ob-ink-tertiary)]">
              No intake forms configured yet.
            </p>
          ) : (
            <div className="divide-y divide-[var(--ob-border)] rounded border border-[var(--ob-border)] bg-[var(--ob-bg)]">
              {forms.map((f) => (
                <div key={f.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div>
                    <span className="font-semibold text-[var(--ob-ink)]">{f.title}</span>{" "}
                    <span className="font-mono text-[11px] text-[var(--ob-accent)]">/intake/{f.slug}</span>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch(`/api/system/intake-forms?id=${encodeURIComponent(f.id)}`, {
                        method: "DELETE",
                        headers: headers(),
                      });
                      await loadAll();
                    }}
                    aria-label={`Delete ${f.title}`}
                    className="rounded p-1 text-[var(--ob-ink-tertiary)] hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </SkeletonRegion>
    </div>
  );
}

