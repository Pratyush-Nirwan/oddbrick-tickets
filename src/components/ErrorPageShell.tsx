"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, Home, RefreshCw, SearchX } from "lucide-react";
import { displayVersion } from "@/lib/version";

interface ErrorPageShellProps {
  code: string;
  title: string;
  description: string;
  variant?: "not-found" | "error";
  digest?: string;
  onRetry?: () => void;
}

export function ErrorPageShell({
  code,
  title,
  description,
  variant = "error",
  digest,
  onRetry,
}: ErrorPageShellProps) {
  const Icon = variant === "not-found" ? SearchX : AlertTriangle;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--pw-bg,#f8fafc)] px-4 py-12 text-[var(--pw-ink,#0f172a)]">
      <div className="w-full max-w-md rounded-xl border border-[var(--pw-border,#e2e8f0)] bg-[var(--pw-surface,#ffffff)] p-6 sm:p-8 shadow-sm">
        <div className="flex items-center justify-between border-b border-[var(--pw-border,#e2e8f0)] pb-4">
          <div className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded bg-[var(--pw-accent,#c84317)] font-mono text-xs font-bold text-white">
              PW
            </div>
            <span className="font-mono text-xs font-semibold tracking-tight">
              PATCHWORK
            </span>
          </div>
          <span className="font-mono text-[11px] text-[var(--pw-ink-tertiary,#64748b)]">
            {displayVersion}
          </span>
        </div>

        <div className="mt-6 space-y-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                variant === "not-found"
                  ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  : "bg-red-500/15 text-[var(--pw-urgent,#dc2626)]"
              }`}
            >
              <Icon className="h-5 w-5" />
            </div>
            <div>
              <div className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--pw-ink-tertiary,#64748b)]">
                Error {code}
              </div>
              <h1 className="text-lg font-semibold leading-tight">{title}</h1>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-[var(--pw-ink-secondary,#475569)]">
            {description}
          </p>

          {digest && (
            <div className="rounded border border-[var(--pw-border,#e2e8f0)] bg-[var(--pw-surface-muted,#f1f5f9)] px-3 py-1.5 font-mono text-[11px] text-[var(--pw-ink-secondary,#475569)]">
              Reference ID: {digest}
            </div>
          )}
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          {onRetry && (
            <button
              type="button"
              data-testid="error-retry-btn"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--pw-accent,#c84317)] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 transition"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Try again
            </button>
          )}
          <Link
            href="/"
            data-testid="error-home-link"
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold transition ${
              onRetry
                ? "border border-[var(--pw-border,#e2e8f0)] bg-[var(--pw-bg,#f8fafc)] text-[var(--pw-ink,#0f172a)] hover:opacity-85"
                : "bg-[var(--pw-accent,#c84317)] text-white hover:opacity-90"
            }`}
          >
            <Home className="h-3.5 w-3.5" />
            Back to Workspace
          </Link>
        </div>
      </div>
    </main>
  );
}
