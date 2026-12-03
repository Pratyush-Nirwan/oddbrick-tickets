import crypto from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { columns, ticketActivities, tickets, users } from "@/db/schema";
import { getSystemSetting } from "@/lib/settings";
import {
  ANALYTICS_DEFINITIONS,
  computeMedian,
  getIsoWeekStartMondayInTz,
  isValidIanaTimezone,
  type AnalyticsRange,
  type ColumnCategory,
} from "./definitions";

import type { EffectiveRole } from "@/db/schema";
import { invalidateOrgAnalyticsCache } from "./org-analytics";

export type AnalyticsScope = "mine" | "team" | "all";

export interface BoardAnalyticsResult {
  boardId: string;
  range: AnalyticsRange;
  scope: AnalyticsScope;
  availableScopes: AnalyticsScope[];
  timezone: string;
  timezoneFallback: boolean;
  generatedAt: string;
  definitions: typeof ANALYTICS_DEFINITIONS;
  kpis: {
    completedCount: number;
    reopenCount: number;
    incompleteHistoryCount: number;
    leadTime: {
      avgHours: number | null;
      medianHours: number | null;
      count: number;
    };
    cycleTime: {
      avgHours: number | null;
      medianHours: number | null;
      count: number;
    };
    totalWip: number;
    overLimitColumns: number;
  };
  throughput: Array<{
    weekStart: string;
    count: number;
  }>;
  timeInColumn: Array<{
    columnId: string;
    name: string;
    category: ColumnCategory | null;
    isDeleted: boolean;
    avgHours: number;
    medianHours: number;
    ticketCount: number;
    hasOpenIntervals: boolean;
  }>;
  wip: Array<{
    columnId: string;
    name: string;
    category: ColumnCategory;
    color: string;
    count: number;
    wipLimit: number | null;
    overLimit: boolean;
  }>;
  memberPerformance: Array<{
    userId: string | null;
    name: string;
    completedCount: number;
    activeWipCount: number;
    medianCycleTimeHours: number | null;
    medianLeadTimeHours: number | null;
    reopenCount: number;
  }>;
  etag: string;
}

const CACHE_TTL_MS = 30_000;
const analyticsCache = new Map<string, { expiresAt: number; data: BoardAnalyticsResult }>();

export function invalidateBoardAnalyticsCache(boardId?: string) {
  invalidateOrgAnalyticsCache();
  if (!boardId) {
    analyticsCache.clear();
    return;
  }
  for (const key of analyticsCache.keys()) {
    if (key.startsWith(`${boardId}:`)) {
      analyticsCache.delete(key);
    }
  }
}

function rangeDays(range: AnalyticsRange): number {
  switch (range) {
    case "7d":
      return 7;
    case "90d":
      return 90;
    default:
      return 30;
  }
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function enumWeeksInRange(start: Date, end: Date, timeZone: string): string[] {
  const weeks: string[] = [];
  const seen = new Set<string>();
  const dayMs = 24 * 60 * 60 * 1000;
  for (let t = start.getTime(); t <= end.getTime(); t += dayMs) {
    const wk = getIsoWeekStartMondayInTz(new Date(t), timeZone);
    if (!seen.has(wk)) {
      seen.add(wk);
      weeks.push(wk);
    }
  }
  const endWk = getIsoWeekStartMondayInTz(end, timeZone);
  if (!seen.has(endWk)) weeks.push(endWk);
  return weeks.sort();
}

export function resolveAnalyticsScope(
  role: EffectiveRole,
  requestedScope?: string | null
): { scope: AnalyticsScope; availableScopes: AnalyticsScope[] } {
  if (role === "admin") {
    const availableScopes: AnalyticsScope[] = ["all", "team", "mine"];
    const scope: AnalyticsScope =
      requestedScope === "team" || requestedScope === "mine" || requestedScope === "all"
        ? requestedScope
        : "all";
    return { scope, availableScopes };
  }
  if (role === "lead") {
    const availableScopes: AnalyticsScope[] = ["team", "mine"];
    const scope: AnalyticsScope =
      requestedScope === "mine" || requestedScope === "team" ? requestedScope : "team";
    return { scope, availableScopes };
  }
  // Members and viewers can only view their own analytics
  return { scope: "mine", availableScopes: ["mine"] };
}

export async function computeBoardAnalytics(
  boardId: string,
  range: AnalyticsRange = "30d",
  options?: {
    userId?: string;
    role?: EffectiveRole;
    requestedScope?: string | null;
  }
): Promise<BoardAnalyticsResult> {
  const appearance = await getSystemSetting("appearance");
  const configuredTz = appearance.timezone || "UTC";
  const tzValid = isValidIanaTimezone(configuredTz);
  const timezone = tzValid ? configuredTz : "UTC";
  const timezoneFallback = !tzValid;

  const role: EffectiveRole = options?.role || "admin";
  const userId = options?.userId || "";
  const { scope, availableScopes } = resolveAnalyticsScope(role, options?.requestedScope);

  const cacheKey = `${boardId}:${range}:${timezone}:${scope}:${scope === "mine" ? userId : "shared"}`;
  const cached = analyticsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const now = new Date();
  const rangeStart = new Date(now.getTime() - rangeDays(range) * 24 * 60 * 60 * 1000);

  const boardCols = await db
    .select()
    .from(columns)
    .where(eq(columns.boardId, boardId))
    .orderBy(asc(columns.position));

  const colMap = new Map(boardCols.map((c) => [c.id, c]));

  const rawBoardTickets = await db
    .select({
      id: tickets.id,
      columnId: tickets.columnId,
      assigneeId: tickets.assigneeId,
      archivedAt: tickets.archivedAt,
      createdAt: tickets.createdAt,
    })
    .from(tickets)
    .where(eq(tickets.boardId, boardId));

  const boardTickets =
    scope === "mine"
      ? rawBoardTickets.filter((t) => Boolean(userId) && t.assigneeId === userId)
      : rawBoardTickets;

  const activityRows = await db
    .select({
      ticketId: ticketActivities.ticketId,
      action: ticketActivities.action,
      details: ticketActivities.details,
      createdAt: ticketActivities.createdAt,
    })
    .from(ticketActivities)
    .innerJoin(tickets, eq(ticketActivities.ticketId, tickets.id))
    .where(
      and(
        eq(tickets.boardId, boardId),
        inArray(ticketActivities.action, [
          "ticket.created",
          "ticket.moved",
          "ticket.archived",
          "ticket.restored",
        ])
      )
    )
    .orderBy(asc(ticketActivities.createdAt), asc(ticketActivities.id));

  const activitiesByTicket = new Map<string, typeof activityRows>();
  for (const row of activityRows) {
    const arr = activitiesByTicket.get(row.ticketId);
    if (arr) arr.push(row);
    else activitiesByTicket.set(row.ticketId, [row]);
  }

  // WIP: current count of non-archived tickets per column
  const wipCountByCol = new Map<string, number>();
  for (const t of boardTickets) {
    if (!t.archivedAt) {
      wipCountByCol.set(t.columnId, (wipCountByCol.get(t.columnId) || 0) + 1);
    }
  }
  const wip = boardCols.map((c) => {
    const count = wipCountByCol.get(c.id) || 0;
    const overLimit = c.wipLimit !== null && count > c.wipLimit;
    return {
      columnId: c.id,
      name: c.name,
      category: c.category as ColumnCategory,
      color: c.color,
      count,
      wipLimit: c.wipLimit,
      overLimit,
    };
  });

  const leadTimesHours: number[] = [];
  const cycleTimesHours: number[] = [];
  let incompleteHistoryCount = 0;
  let reopenCount = 0;

  const weekCounts = new Map<string, number>();
  for (const wk of enumWeeksInRange(rangeStart, now, timezone)) {
    weekCounts.set(wk, 0);
  }

  // Time in column accumulators: columnId -> array of per-ticket dwell hours
  const colDwellByTicket = new Map<string, number[]>();
  const colSnapshotNames = new Map<string, string>();
  const colHasOpenInterval = new Set<string>();

  // Per-person accumulators (only populated for team / all scopes)
  interface MemberAcc {
    completedCount: number;
    activeWipCount: number;
    leadHours: number[];
    cycleHours: number[];
    reopenCount: number;
  }
  const memberStats = new Map<string, MemberAcc>();
  const getMemberAcc = (uid: string | null): MemberAcc => {
    const key = uid || "__unassigned";
    let acc = memberStats.get(key);
    if (!acc) {
      acc = {
        completedCount: 0,
        activeWipCount: 0,
        leadHours: [],
        cycleHours: [],
        reopenCount: 0,
      };
      memberStats.set(key, acc);
    }
    return acc;
  };

  if (scope === "team" || scope === "all") {
    for (const t of boardTickets) {
      if (!t.archivedAt && colMap.get(t.columnId)?.category !== "done") {
        getMemberAcc(t.assigneeId).activeWipCount++;
      }
    }
  }

  for (const t of boardTickets) {
    const acts = activitiesByTicket.get(t.id) || [];
    const createdAct = acts.find((a) => a.action === "ticket.created");
    if (!createdAct) {
      incompleteHistoryCount++;
      continue;
    }

    const createdMeta = (createdAct.details || {}) as Record<string, unknown>;
    const initialColId =
      typeof createdMeta.columnId === "string"
        ? createdMeta.columnId
        : typeof createdMeta.toColumnId === "string"
        ? createdMeta.toColumnId
        : null;
    const initialColName =
      typeof createdMeta.columnName === "string" ? createdMeta.columnName : undefined;
    if (initialColId && initialColName) colSnapshotNames.set(initialColId, initialColName);

    // Build chronological state intervals
    interface ColInterval {
      columnId: string;
      start: Date;
      end: Date;
      isOpen: boolean;
    }
    const intervals: ColInterval[] = [];
    let currentColId: string | null = initialColId;
    let intervalStart: Date = createdAct.createdAt;
    let firstActiveAt: Date | null =
      initialColId && colMap.get(initialColId)?.category === "active"
        ? createdAct.createdAt
        : null;
    let lastDoneEntryAt: Date | null =
      initialColId && colMap.get(initialColId)?.category === "done"
        ? createdAct.createdAt
        : null;
    let wasEverDone = lastDoneEntryAt !== null;
    let ticketReopened = false;

    for (const act of acts) {
      if (act.action === "ticket.moved") {
        const meta = (act.details || {}) as Record<string, unknown>;
        const fromId = typeof meta.fromColumnId === "string" ? meta.fromColumnId : currentColId;
        const toId = typeof meta.toColumnId === "string" ? meta.toColumnId : null;
        if (typeof meta.fromColumnName === "string" && fromId) {
          colSnapshotNames.set(fromId, meta.fromColumnName);
        }
        if (typeof meta.toColumnName === "string" && toId) {
          colSnapshotNames.set(toId, meta.toColumnName);
        }
        if (fromId) {
          intervals.push({
            columnId: fromId,
            start: intervalStart,
            end: act.createdAt,
            isOpen: false,
          });
        }
        currentColId = toId;
        intervalStart = act.createdAt;

        const toCat = toId ? colMap.get(toId)?.category : undefined;
        if (toCat === "active" && !firstActiveAt) {
          firstActiveAt = act.createdAt;
        }
        if (toCat === "done") {
          if (wasEverDone) ticketReopened = true;
          wasEverDone = true;
          lastDoneEntryAt = act.createdAt;
        } else if (wasEverDone && toCat) {
          ticketReopened = true;
        }
      } else if (act.action === "ticket.archived") {
        if (currentColId) {
          intervals.push({
            columnId: currentColId,
            start: intervalStart,
            end: act.createdAt,
            isOpen: false,
          });
          currentColId = null;
        }
      } else if (act.action === "ticket.restored") {
        currentColId = t.columnId;
        intervalStart = act.createdAt;
      }
    }

    if (currentColId && !t.archivedAt) {
      intervals.push({
        columnId: currentColId,
        start: intervalStart,
        end: now,
        isOpen: true,
      });
    }

    // Time in column for intervals overlapping [rangeStart, now]
    const ticketColTotals = new Map<string, number>();
    for (const iv of intervals) {
      if (iv.end < rangeStart || iv.start > now) continue;
      const hours = Math.max(0, (iv.end.getTime() - iv.start.getTime()) / 3_600_000);
      ticketColTotals.set(iv.columnId, (ticketColTotals.get(iv.columnId) || 0) + hours);
      if (iv.isOpen) colHasOpenInterval.add(iv.columnId);
    }
    for (const [cid, totalHrs] of ticketColTotals.entries()) {
      const arr = colDwellByTicket.get(cid);
      if (arr) arr.push(totalHrs);
      else colDwellByTicket.set(cid, [totalHrs]);
    }

    // Completed check: currently non-archived and in a 'done' column
    const currentCol = colMap.get(t.columnId);
    if (!t.archivedAt && currentCol?.category === "done" && lastDoneEntryAt) {
      if (lastDoneEntryAt >= rangeStart && lastDoneEntryAt <= now) {
        const leadHrs = Math.max(
          0,
          (lastDoneEntryAt.getTime() - createdAct.createdAt.getTime()) / 3_600_000
        );
        leadTimesHours.push(leadHrs);

        if (firstActiveAt && firstActiveAt <= lastDoneEntryAt) {
          const cycleHrs = Math.max(
            0,
            (lastDoneEntryAt.getTime() - firstActiveAt.getTime()) / 3_600_000
          );
          cycleTimesHours.push(cycleHrs);
        }

        if (ticketReopened) reopenCount++;

        const wk = getIsoWeekStartMondayInTz(lastDoneEntryAt, timezone);
        weekCounts.set(wk, (weekCounts.get(wk) || 0) + 1);

        if (scope === "team" || scope === "all") {
          const acc = getMemberAcc(t.assigneeId);
          acc.completedCount++;
          acc.leadHours.push(leadHrs);
          if (firstActiveAt && firstActiveAt <= lastDoneEntryAt) {
            acc.cycleHours.push(
              Math.max(0, (lastDoneEntryAt.getTime() - firstActiveAt.getTime()) / 3_600_000)
            );
          }
          if (ticketReopened) acc.reopenCount++;
        }
      }
    }
  }

  const avg = (arr: number[]) =>
    arr.length === 0 ? null : round1(arr.reduce((s, v) => s + v, 0) / arr.length);
  const med = (arr: number[]) => {
    const m = computeMedian(arr);
    return m === null ? null : round1(m);
  };

  const timeInColumn: BoardAnalyticsResult["timeInColumn"] = [];
  // First current columns in board order
  for (const col of boardCols) {
    const vals = colDwellByTicket.get(col.id) || [];
    timeInColumn.push({
      columnId: col.id,
      name: col.name,
      category: col.category as ColumnCategory,
      isDeleted: false,
      avgHours: avg(vals) ?? 0,
      medianHours: med(vals) ?? 0,
      ticketCount: vals.length,
      hasOpenIntervals: colHasOpenInterval.has(col.id),
    });
  }
  // Then any deleted columns that had visits in range
  for (const [cid, vals] of colDwellByTicket.entries()) {
    if (colMap.has(cid)) continue;
    const snap = colSnapshotNames.get(cid) || "Unknown";
    timeInColumn.push({
      columnId: cid,
      name: `Deleted column: ${snap}`,
      category: null,
      isDeleted: true,
      avgHours: avg(vals) ?? 0,
      medianHours: med(vals) ?? 0,
      ticketCount: vals.length,
      hasOpenIntervals: colHasOpenInterval.has(cid),
    });
  }

  let memberPerformance: BoardAnalyticsResult["memberPerformance"] = [];
  if (scope === "team" || scope === "all") {
    const userIds = Array.from(memberStats.keys()).filter((k) => k !== "__unassigned");
    const userNames = new Map<string, string>();
    if (userIds.length > 0) {
      const userRows = await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, userIds));
      for (const u of userRows) {
        userNames.set(u.id, u.name);
      }
    }
    memberPerformance = Array.from(memberStats.entries())
      .map(([key, acc]) => ({
        userId: key === "__unassigned" ? null : key,
        name: key === "__unassigned" ? "Unassigned" : userNames.get(key) || "Unknown",
        completedCount: acc.completedCount,
        activeWipCount: acc.activeWipCount,
        medianCycleTimeHours: med(acc.cycleHours),
        medianLeadTimeHours: med(acc.leadHours),
        reopenCount: acc.reopenCount,
      }))
      .sort((a, b) => {
        if (b.completedCount !== a.completedCount) return b.completedCount - a.completedCount;
        const aCyc = a.medianCycleTimeHours ?? Number.POSITIVE_INFINITY;
        const bCyc = b.medianCycleTimeHours ?? Number.POSITIVE_INFINITY;
        if (aCyc !== bCyc) return aCyc - bCyc;
        if (b.activeWipCount !== a.activeWipCount) return b.activeWipCount - a.activeWipCount;
        return a.name.localeCompare(b.name);
      });
  }

  const payloadWithoutEtag = {
    boardId,
    range,
    scope,
    availableScopes,
    timezone,
    timezoneFallback,
    generatedAt: now.toISOString(),
    definitions: ANALYTICS_DEFINITIONS,
    kpis: {
      completedCount: leadTimesHours.length,
      reopenCount,
      incompleteHistoryCount,
      leadTime: {
        avgHours: avg(leadTimesHours),
        medianHours: med(leadTimesHours),
        count: leadTimesHours.length,
      },
      cycleTime: {
        avgHours: avg(cycleTimesHours),
        medianHours: med(cycleTimesHours),
        count: cycleTimesHours.length,
      },
      totalWip: wip.reduce((s, c) => s + c.count, 0),
      overLimitColumns: wip.filter((c) => c.overLimit).length,
    },
    throughput: Array.from(weekCounts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([weekStart, count]) => ({ weekStart, count })),
    timeInColumn,
    wip,
    memberPerformance,
  };

  const etag = `"${crypto
    .createHash("sha1")
    .update(JSON.stringify({ ...payloadWithoutEtag, generatedAt: undefined }))
    .digest("hex")}"`;

  const result: BoardAnalyticsResult = { ...payloadWithoutEtag, etag };
  analyticsCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: result });
  return result;
}
