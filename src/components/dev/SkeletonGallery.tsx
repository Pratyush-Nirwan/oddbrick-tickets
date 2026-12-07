"use client";

import React, { useState } from "react";
import {
  Skeleton,
  SkeletonChip,
  SkeletonCircle,
  SkeletonText,
  Surface,
  type SkeletonSurfaceVariant,
} from "@/components/ui/skeleton";
import { BoardSkeleton } from "@/components/skeletons/BoardSkeleton";
import { TicketPanelSkeleton } from "@/components/skeletons/TicketPanelSkeleton";
import { SearchPaletteSkeleton } from "@/components/skeletons/SearchPaletteSkeleton";
import { SystemSectionSkeleton } from "@/components/skeletons/SystemConfigSkeleton";

const SURFACE_CASES: Array<{
  variant: SkeletonSurfaceVariant;
  label: string;
  bgClass: string;
}> = [
  { variant: "page", label: "Page (--ob-bg)", bgClass: "bg-[var(--ob-bg)]" },
  { variant: "surface", label: "Surface (--ob-surface)", bgClass: "bg-[var(--ob-surface)]" },
  { variant: "rail", label: "Sidebar Rail (--ob-rail-bg)", bgClass: "bg-[var(--ob-rail-bg)] text-[var(--ob-rail-ink)]" },
  { variant: "card", label: "Card (--ob-bg)", bgClass: "bg-[var(--ob-bg)]" },
  { variant: "panel", label: "Panel (--ob-surface)", bgClass: "bg-[var(--ob-surface)]" },
  { variant: "popover", label: "Popover (--ob-surface)", bgClass: "bg-[var(--ob-surface)]" },
  { variant: "dropdown", label: "Dropdown (--ob-surface)", bgClass: "bg-[var(--ob-surface)]" },
  { variant: "dialog", label: "Dialog (--ob-surface)", bgClass: "bg-[var(--ob-surface)]" },
  { variant: "sheet", label: "Sheet (--ob-surface)", bgClass: "bg-[var(--ob-surface)]" },
  { variant: "table-header", label: "Table Header (--ob-surface-muted)", bgClass: "bg-[var(--ob-surface-muted)]" },
  { variant: "table-row", label: "Table Row (--ob-surface)", bgClass: "bg-[var(--ob-surface)]" },
  { variant: "table-stripe", label: "Table Stripe (--ob-surface-muted)", bgClass: "bg-[var(--ob-surface-muted)]" },
  { variant: "table-hover", label: "Table Hover (--ob-surface-hover)", bgClass: "bg-[var(--ob-surface-hover)]" },
  { variant: "table-selected", label: "Table Selected (--ob-accent-soft)", bgClass: "bg-[var(--ob-accent-soft)]" },
  { variant: "input", label: "Input / Select (--ob-bg)", bgClass: "bg-[var(--ob-bg)]" },
  { variant: "toast", label: "Toast (--ob-surface)", bgClass: "bg-[var(--ob-surface)]" },
  { variant: "tooltip", label: "Tooltip (--ob-surface)", bgClass: "bg-[var(--ob-surface)]" },
  { variant: "command", label: "Command Palette (--ob-surface)", bgClass: "bg-[var(--ob-surface)]" },
  { variant: "code", label: "Code Block (--ob-bg)", bgClass: "bg-[var(--ob-bg)]" },
  { variant: "accent", label: "Accent Tint (--ob-accent-soft)", bgClass: "bg-[var(--ob-accent-soft)]" },
  { variant: "success", label: "Success Tint (--ob-success-soft)", bgClass: "bg-[var(--ob-success-soft)]" },
  { variant: "warning", label: "Warning Tint (--ob-warning-soft)", bgClass: "bg-[var(--ob-warning-soft)]" },
  { variant: "destructive", label: "Destructive Tint (--ob-destructive-soft)", bgClass: "bg-[var(--ob-destructive-soft)]" },
  { variant: "info", label: "Info Tint (--ob-info-soft)", bgClass: "bg-[var(--ob-info-soft)]" },
  { variant: "chip", label: "Status Chip (--ob-surface-muted)", bgClass: "bg-[var(--ob-surface-muted)]" },
];

export function SkeletonGallery() {
  const [dark, setDark] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [forcedOutline, setForcedOutline] = useState(false);

  const toggleDark = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
  };

  const toggleReduced = () => {
    const next = !reduced;
    setReduced(next);
    if (next) document.documentElement.dataset.reduceMotion = "true";
    else delete document.documentElement.dataset.reduceMotion;
  };

  return (
    <Surface
      as="main"
      variant="page"
      data-testid="skeleton-gallery"
      className="min-h-screen bg-[var(--ob-bg)] p-6 text-[var(--ob-ink)] space-y-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--ob-border)] pb-4">
        <div>
          <h1 className="text-lg font-semibold">Tickets by Oddbrick Skeleton & Surface Gallery (Dev Only)</h1>
          <p className="text-xs text-[var(--ob-ink-secondary)]">
            Surface-derived OKLCH skeleton contrast matrix and side-by-side compositions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            data-testid="gallery-toggle-theme"
            onClick={toggleDark}
            className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-3 py-1.5 font-medium"
          >
            Theme: {dark ? "Dark" : "Light"}
          </button>
          <button
            type="button"
            data-testid="gallery-toggle-motion"
            onClick={toggleReduced}
            className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-3 py-1.5 font-medium"
          >
            Reduce motion: {reduced ? "On" : "Off"}
          </button>
          <button
            type="button"
            data-testid="gallery-toggle-forced"
            onClick={() => setForcedOutline((v) => !v)}
            className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-3 py-1.5 font-medium"
          >
            Forced-colors preview: {forcedOutline ? "On" : "Off"}
          </button>
        </div>
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Surface Token Matrix (25 Surfaces)</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {SURFACE_CASES.map((sc) => (
            <Surface
              key={sc.variant}
              variant={sc.variant}
              data-testid={`gallery-surface-${sc.variant}`}
              className={`rounded-lg border border-[var(--ob-border)] p-4 space-y-3 ${sc.bgClass}`}
              style={forcedOutline ? { outline: "1px solid currentColor" } : undefined}
            >
              <div className="text-xs font-mono font-semibold">{sc.label}</div>
              <div className="flex items-center gap-2.5">
                <SkeletonCircle size={28} />
                <div className="flex-1 space-y-1.5">
                  <Skeleton data-testid={`gallery-sk-${sc.variant}`} className="h-3.5 w-3/4" />
                  <Skeleton className="h-2.5 w-1/2" />
                </div>
                <SkeletonChip width={48} height={18} />
              </div>
              <SkeletonText lines={2} lineHeightClass="h-2.5" />
            </Surface>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Nested Surfaces (Page → Panel → Card → Chip)</h2>
        <Surface variant="panel" data-testid="gallery-nested-panel" className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)] p-4 space-y-3">
          <Skeleton data-testid="gallery-nested-sk-panel" className="h-3.5 w-40" />
          <Surface variant="card" data-testid="gallery-nested-card" className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] p-3 space-y-2">
            <Skeleton data-testid="gallery-nested-sk-card" className="h-3.5 w-36" />
            <Surface variant="chip" data-testid="gallery-nested-chip" className="inline-flex items-center gap-2 rounded-full bg-[var(--ob-surface-muted)] px-3 py-1">
              <Skeleton data-testid="gallery-nested-sk-chip" className="h-3 w-16" />
            </Surface>
          </Surface>
        </Surface>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Region Compositions</h2>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-lg border border-[var(--ob-border)] overflow-hidden">
            <TicketPanelSkeleton />
          </div>
          <div className="space-y-4">
            <div className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-surface)]">
              <SearchPaletteSkeleton />
            </div>
            <SystemSectionSkeleton variant="users" />
          </div>
        </div>
        <div className="rounded-lg border border-[var(--ob-border)] overflow-hidden">
          <BoardSkeleton />
        </div>
      </section>
    </Surface>
  );
}
