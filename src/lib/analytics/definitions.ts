export type ColumnCategory = "todo" | "active" | "done";

export const VALID_COLUMN_CATEGORIES: readonly ColumnCategory[] = [
  "todo",
  "active",
  "done",
] as const;

export const ANALYTICS_RANGES = ["7d", "30d", "90d"] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

export const ANALYTICS_DEFINITIONS = {
  leadTime:
    "Time from ticket creation to the most recent time it entered a Done column (for tickets currently in Done).",
  cycleTime:
    "Time from the first entry into an Active column to the most recent Done completion. Tickets that skipped Active count for Lead Time only.",
  throughput:
    "Completed tickets per week (Monday-start in the organization timezone) by latest Done completion timestamp.",
  timeInColumn:
    "Total dwell time spent in each column across all visits, including open time for tickets currently in the column.",
  wip: "Current count of non-archived tickets in each column compared against its configured WIP limit.",
  incompleteHistory:
    "Tickets missing a creation row or valid transition history are excluded from time metrics and reported separately.",
} as const;

/**
 * Deterministic column workflow category heuristic used for new boards and backfills.
 */
export function inferColumnCategory(
  name: string,
  index?: number,
  totalCount?: number
): ColumnCategory {
  const norm = name.trim().toLowerCase().replace(/[-_\s]+/g, " ");
  if (
    /\b(done|closed|complete|completed|released|shipped)\b/.test(norm) ||
    (index !== undefined &&
      totalCount !== undefined &&
      totalCount > 1 &&
      index === totalCount - 1)
  ) {
    return "done";
  }
  if (
    /\b(backlog|todo|to do|triage|new)\b/.test(norm) ||
    index === 0
  ) {
    return "todo";
  }
  return "active";
}

export function isValidIanaTimezone(tz: string): boolean {
  if (!tz || typeof tz !== "string") return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function formatDurationHours(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return "—";
  if (hours < 48) {
    return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)}h`;
  }
  return `${(hours / 24).toFixed(1)}d`;
}

/**
 * Returns YYYY-MM-DD for the Monday of the week containing `date` in `timeZone`.
 */
export function getIsoWeekStartMondayInTz(date: Date, timeZone = "UTC"): string {
  const safeTz = isValidIanaTimezone(timeZone) ? timeZone : "UTC";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(date);

  const map = new Map(parts.map((p) => [p.type, p.value]));
  const year = Number(map.get("year"));
  const month = Number(map.get("month"));
  const day = Number(map.get("day"));
  const weekday = map.get("weekday") || "Mon";

  const offsetMap: Record<string, number> = {
    Mon: 0,
    Tue: 1,
    Wed: 2,
    Thu: 3,
    Fri: 4,
    Sat: 5,
    Sun: 6,
  };
  const diff = offsetMap[weekday] ?? 0;
  const utcDay = new Date(Date.UTC(year, month - 1, day - diff));
  return utcDay.toISOString().slice(0, 10);
}
