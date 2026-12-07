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
    <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--ob-bg,#f8fafc)] px-4 py-12 text-[var(--ob-ink,#0f172a)]">
      <div className="w-full max-w-md rounded-xl border border-[var(--ob-border,#e2e8f0)] bg-[var(--ob-surface,#ffffff)] p-6 sm:p-8 shadow-sm">
        <div className="flex items-center justify-between border-b border-[var(--ob-border,#e2e8f0)] pb-4">
          <div className="flex items-center gap-2.5">
            <svg width="24" height="24" viewBox="0 0 48 48" fill="none" aria-hidden="true">
              <rect x="4" y="4" width="40" height="40" rx="10" fill="#141920" />
              <g transform="rotate(-12 24 24)">
                <path d="M10 16C10 14.9 10.9 14 12 14H36C37.1 14 38 14.9 38 16V20.5C36.2 20.5 34.8 22.1 34.8 24C34.8 25.9 36.2 27.5 38 27.5V32C38 33.1 37.1 34 36 34H12C10.9 34 10 33.1 10 32V27.5C11.8 27.5 13.2 25.9 13.2 24C13.2 22.1 11.8 20.5 10 20.5V16Z" fill="#EAEEF3" />
                <path d="M10 16C10 14.9 10.9 14 12 14H19V34H12C10.9 34 10 33.1 10 32V27.5C11.8 27.5 13.2 25.9 13.2 24C13.2 22.1 11.8 20.5 10 20.5V16Z" fill="#F05A28" />
                <line x1="19" y1="16" x2="19" y2="32" stroke="#141920" strokeWidth="1.8" strokeDasharray="2.2 2.2" />
                <line x1="23.5" y1="21" x2="31.5" y2="21" stroke="#141920" strokeWidth="2.2" strokeLinecap="round" />
                <line x1="23.5" y1="27" x2="29.5" y2="27" stroke="#141920" strokeWidth="2.2" strokeLinecap="round" />
              </g>
            </svg>
            <div className="flex flex-col leading-none">
              <span className="font-mono text-xs font-semibold tracking-tight">
                Tickets
              </span>
              <span className="font-mono text-[9px] text-[var(--ob-ink-tertiary,#64748b)]">
                by Oddbrick
              </span>
            </div>
          </div>
          <span className="font-mono text-[11px] text-[var(--ob-ink-tertiary,#64748b)]">
            {displayVersion}
          </span>
        </div>

        <div className="mt-6 space-y-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                variant === "not-found"
                  ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  : "bg-red-500/15 text-[var(--ob-urgent,#dc2626)]"
              }`}
            >
              <Icon className="h-5 w-5" />
            </div>
            <div>
              <div className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--ob-ink-tertiary,#64748b)]">
                Error {code}
              </div>
              <h1 className="text-lg font-semibold leading-tight">{title}</h1>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-[var(--ob-ink-secondary,#475569)]">
            {description}
          </p>

          {digest && (
            <div className="rounded border border-[var(--ob-border,#e2e8f0)] bg-[var(--ob-surface-muted,#f1f5f9)] px-3 py-1.5 font-mono text-[11px] text-[var(--ob-ink-secondary,#475569)]">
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
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--ob-accent,#c84317)] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 transition"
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
                ? "border border-[var(--ob-border,#e2e8f0)] bg-[var(--ob-bg,#f8fafc)] text-[var(--ob-ink,#0f172a)] hover:opacity-85"
                : "bg-[var(--ob-accent,#c84317)] text-white hover:opacity-90"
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
