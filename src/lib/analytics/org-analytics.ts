import crypto from "node:crypto";
import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  boards,
  columns,
  projects,
  teams,
  ticketActivities,
  ticketComments,
  ticketLinks,
  tickets,
  users,
} from "@/db/schema";
import { AppError } from "@/lib/errors";
import { getSystemSetting } from "@/lib/settings";
import {
  ANALYTICS_DEFINITIONS,
  computeMedian,
  getIsoWeekStartMondayInTz,
  isValidIanaTimezone,
  type AnalyticsRange,
  type ColumnCategory,
} from "./definitions";

export interface OrgAnalyticsResult {
  orgId: string;
  range: AnalyticsRange;
  timezone: string;
  timezoneFallback: boolean;
  generatedAt: string;
  filters: {
    teamId: string | null;
    projectId: string | null;
    teams: Array<{ id: string; name: string }>;
    projects: Array<{ id: string; teamId: string; name: string; key: string }>;
  };
  definitions: typeof ANALYTICS_DEFINITIONS;
  kpis: {
    cycleTime: {
      avgHours: number | null;
      medianHours: number | null;
      count: number;
      deltaPct: number | null;
    };
    leadTime: {
      avgHours: number | null;
      medianHours: number | null;
      count: number;
      deltaPct: number | null;
    };
    throughput: {
      completedCount: number;
      deltaPct: number | null;
      reopenCount: number;
      reopenRatePct: number | null;
    };
    wip: {
      totalActiveWip: number;
      overLimitColumns: number;
    };
    schedule: {
      overdueCount: number;
      dueSoonCount: number;
    };
    hygiene: {
      unassignedOpenCount: number;
      incompleteHistoryCount: number;
    };
  };
  deliveryFlow: {
    weekly: Array<{ weekStart: string; created: number; completed: number }>;
    stageByTeam: Array<{
      teamId: string;
      teamName: string;
      todo: number;
      active: number;
      done: number;
      overLimitColumns: number;
      overdueCount: number;
    }>;
  };
  teamMatrix: Array<{
    teamId: string;
    teamName: string;
    completedCount: number;
    medianCycleTimeHours: number | null;
    medianLeadTimeHours: number | null;
    activeWip: number;
    overLimitColumns: number;
    overdueCount: number;
    unassignedCount: number;
    reopenRatePct: number | null;
    boards: Array<{
      boardId: string;
      boardName: string;
      projectId: string;
      projectName: string;
      projectKey: string;
      completedCount: number;
      medianCycleTimeHours: number | null;
      medianLeadTimeHours: number | null;
      activeWip: number;
      overLimitColumns: number;
      overdueCount: number;
      unassignedCount: number;
      reopenRatePct: number | null;
    }>;
  }>;
  bottlenecks: {
    stageDwell: Array<{
      stage: "todo" | "active";
      avgHours: number;
      medianHours: number;
      ticketCount: number;
    }>;
    slowestColumns: Array<{
      columnId: string;
      name: string;
      boardName: string;
      category: ColumnCategory | null;
      isDeleted: boolean;
      avgHours: number;
      medianHours: number;
      ticketCount: number;
      hasOpenIntervals: boolean;
    }>;
    priorityBreakdown: Array<{
      priority: "urgent" | "high" | "medium" | "low" | "none";
      count: number;
    }>;
    risk: {
      urgentHighOverdue: number;
      urgentHighUnassigned: number;
      staleOver14d: number;
    };
  };
  engineeringActivity: {
    bySource: Array<{ source: string; count: number }>;
    commentsInRange: number;
    linksInRange: number;
    topReopenedTickets: Array<{
      id: string;
      key: string;
      title: string;
      boardId: string;
      reopenCount: number;
    }>;
  };
  contributors: Array<{
    userId: string | null;
    name: string;
    completedCount: number;
    medianCycleTimeHours: number | null;
    medianLeadTimeHours: number | null;
    activeWipCount: number;
    overdueCount: number;
    reopenCount: number;
    teams: string[];
  }>;
  etag: string;
}

const CACHE_TTL_MS = 30_000;
const orgAnalyticsCache = new Map<string, { expiresAt: number; data: OrgAnalyticsResult }>();

export function invalidateOrgAnalyticsCache(orgId?: string) {
  if (!orgId) {
    orgAnalyticsCache.clear();
    return;
  }
  for (const key of orgAnalyticsCache.keys()) {
    if (key.startsWith(`${orgId}:`)) {
      orgAnalyticsCache.delete(key);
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

function calcDeltaPct(curr: number | null, prev: number | null): number | null {
  if (curr === null || prev === null || prev === 0) return null;
  return round1(((curr - prev) / prev) * 100);
}

function ymdInTimezone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function enumWeeksInRange(start: Date, end: Date, timeZone: string): string[] {
  const weeks: string[] = [];
  const seen = new Set<string>();
  const dayMs = 86_400_000;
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

export async function computeOrgAnalytics(
  orgId: string,
  options?: {
    range?: AnalyticsRange;
    teamId?: string | null;
    projectId?: string | null;
  }
): Promise<OrgAnalyticsResult> {
  const range: AnalyticsRange = options?.range || "30d";
  const teamId = options?.teamId || null;
  const projectId = options?.projectId || null;

  const appearance = await getSystemSetting("appearance");
  const configuredTz = appearance.timezone || "UTC";
  const tzValid = isValidIanaTimezone(configuredTz);
  const timezone = tzValid ? configuredTz : "UTC";
  const timezoneFallback = !tzValid;

  const cacheKey = `${orgId}:${range}:${teamId || "all"}:${projectId || "all"}:${timezone}`;
  const cached = orgAnalyticsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const orgTeams = await db
    .select({ id: teams.id, name: teams.name })
    .from(teams)
    .where(eq(teams.orgId, orgId))
    .orderBy(asc(teams.name));

  const orgProjects = await db
    .select({ id: projects.id, teamId: projects.teamId, name: projects.name, key: projects.key })
    .from(projects)
    .where(eq(projects.orgId, orgId))
    .orderBy(asc(projects.name));

  if (teamId && !orgTeams.some((t) => t.id === teamId)) {
    throw new AppError("Team not found in organization", 404);
  }
  if (projectId) {
    const proj = orgProjects.find((p) => p.id === projectId);
    if (!proj) throw new AppError("Project not found in organization", 404);
    if (teamId && proj.teamId !== teamId) {
      throw new AppError("Project does not belong to selected team", 400);
    }
  }

  const orgBoards = await db
    .select({
      id: boards.id,
      name: boards.name,
      projectId: boards.projectId,
      teamId: boards.teamId,
    })
    .from(boards)
    .where(eq(boards.orgId, orgId))
    .orderBy(asc(boards.name));

  const scopedTeams = teamId ? orgTeams.filter((t) => t.id === teamId) : orgTeams;
  const scopedProjects = orgProjects.filter(
    (p) => (!teamId || p.teamId === teamId) && (!projectId || p.id === projectId)
  );
  const scopedBoards = orgBoards.filter(
    (b) => (!teamId || b.teamId === teamId) && (!projectId || b.projectId === projectId)
  );

  const teamMap = new Map(orgTeams.map((t) => [t.id, t]));
  const projectMap = new Map(orgProjects.map((p) => [p.id, p]));
  const boardMap = new Map(scopedBoards.map((b) => [b.id, b]));
  const scopedBoardIds = scopedBoards.map((b) => b.id);

  const now = new Date();
  const days = rangeDays(range);
  const rangeStart = new Date(now.getTime() - days * 86_400_000);
  const priorStart = new Date(rangeStart.getTime() - days * 86_400_000);
  const staleCutoff = new Date(now.getTime() - 14 * 86_400_000);
  const todayYmd = ymdInTimezone(now, timezone);
  const sevenDaysYmd = ymdInTimezone(new Date(now.getTime() + 7 * 86_400_000), timezone);

  const weekOrder = enumWeeksInRange(rangeStart, now, timezone);
  const weeklyMap = new Map<string, { created: number; completed: number }>();
  for (const wk of weekOrder) weeklyMap.set(wk, { created: 0, completed: 0 });

  const scopedCols =
    scopedBoardIds.length > 0
      ? await db
          .select()
          .from(columns)
          .where(inArray(columns.boardId, scopedBoardIds))
          .orderBy(asc(columns.position))
      : [];
  const colMap = new Map(scopedCols.map((c) => [c.id, c]));

  const scopedTickets =
    scopedBoardIds.length > 0
      ? await db
          .select({
            id: tickets.id,
            boardId: tickets.boardId,
            projectId: tickets.projectId,
            teamId: tickets.teamId,
            columnId: tickets.columnId,
            key: tickets.key,
            title: tickets.title,
            priority: tickets.priority,
            assigneeId: tickets.assigneeId,
            archivedAt: tickets.archivedAt,
            createdAt: tickets.createdAt,
            dueDate: tickets.dueDate,
            updatedAt: tickets.updatedAt,
          })
          .from(tickets)
          .where(inArray(tickets.boardId, scopedBoardIds))
      : [];

  const ticketIds = scopedTickets.map((t) => t.id);

  const lifecycleActs =
    ticketIds.length > 0
      ? await db
          .select({
            ticketId: ticketActivities.ticketId,
            action: ticketActivities.action,
            details: ticketActivities.details,
            createdAt: ticketActivities.createdAt,
          })
          .from(ticketActivities)
          .where(
            and(
              inArray(ticketActivities.ticketId, ticketIds),
              inArray(ticketActivities.action, [
                "ticket.created",
                "ticket.moved",
                "ticket.archived",
                "ticket.restored",
              ])
            )
          )
          .orderBy(asc(ticketActivities.createdAt), asc(ticketActivities.id))
      : [];

  const actsInRange =
    ticketIds.length > 0
      ? await db
          .select({
            details: ticketActivities.details,
          })
          .from(ticketActivities)
          .where(
            and(
              inArray(ticketActivities.ticketId, ticketIds),
              gte(ticketActivities.createdAt, rangeStart),
              lte(ticketActivities.createdAt, now)
            )
          )
      : [];

  const commentsInRange =
    ticketIds.length > 0
      ? (
          await db
            .select({ count: sql<number>`count(*)::int` })
            .from(ticketComments)
            .where(
              and(
                inArray(ticketComments.ticketId, ticketIds),
                gte(ticketComments.createdAt, rangeStart),
                lte(ticketComments.createdAt, now)
              )
            )
        )[0]?.count ?? 0
      : 0;

  const linksInRange =
    ticketIds.length > 0
      ? (
          await db
            .select({ count: sql<number>`count(*)::int` })
            .from(ticketLinks)
            .where(
              and(
                inArray(ticketLinks.ticketId, ticketIds),
                gte(ticketLinks.createdAt, rangeStart),
                lte(ticketLinks.createdAt, now)
              )
            )
        )[0]?.count ?? 0
      : 0;

  const actsByTicket = new Map<string, typeof lifecycleActs>();
  for (const row of lifecycleActs) {
    const arr = actsByTicket.get(row.ticketId);
    if (arr) arr.push(row);
    else actsByTicket.set(row.ticketId, [row]);
  }

  // Accumulators
  const leadCurr: number[] = [];
  const cycleCurr: number[] = [];
  const leadPrev: number[] = [];
  const cyclePrev: number[] = [];
  let completedCurr = 0;
  let completedPrev = 0;
  let reopenCurr = 0;
  let incompleteHistoryCount = 0;
  let totalActiveWip = 0;
  let overdueCount = 0;
  let dueSoonCount = 0;
  let unassignedOpenCount = 0;
  let urgentHighOverdue = 0;
  let urgentHighUnassigned = 0;
  let staleOver14d = 0;

  const priorityCounts = new Map<
    "urgent" | "high" | "medium" | "low" | "none",
    number
  >([
    ["urgent", 0],
    ["high", 0],
    ["medium", 0],
    ["low", 0],
    ["none", 0],
  ]);

  const wipByCol = new Map<string, number>();
  const stageByTeamMap = new Map<
    string,
    { todo: number; active: number; done: number; overLimitColumns: number; overdueCount: number }
  >();
  for (const tm of scopedTeams) {
    stageByTeamMap.set(tm.id, {
      todo: 0,
      active: 0,
      done: 0,
      overLimitColumns: 0,
      overdueCount: 0,
    });
  }

  interface ScopeAcc {
    completedCount: number;
    leadHours: number[];
    cycleHours: number[];
    activeWip: number;
    overdueCount: number;
    unassignedCount: number;
    reopenCount: number;
  }
  const makeScopeAcc = (): ScopeAcc => ({
    completedCount: 0,
    leadHours: [],
    cycleHours: [],
    activeWip: 0,
    overdueCount: 0,
    unassignedCount: 0,
    reopenCount: 0,
  });
  const teamAccMap = new Map<string, ScopeAcc>();
  const boardAccMap = new Map<string, ScopeAcc>();
  for (const tm of scopedTeams) teamAccMap.set(tm.id, makeScopeAcc());
  for (const bd of scopedBoards) boardAccMap.set(bd.id, makeScopeAcc());

  interface ContribAcc {
    completedCount: number;
    leadHours: number[];
    cycleHours: number[];
    activeWipCount: number;
    overdueCount: number;
    reopenCount: number;
    teams: Set<string>;
  }
  const contribMap = new Map<string, ContribAcc>();
  const getContrib = (uid: string | null): ContribAcc => {
    const key = uid || "__unassigned";
    let acc = contribMap.get(key);
    if (!acc) {
      acc = {
        completedCount: 0,
        leadHours: [],
        cycleHours: [],
        activeWipCount: 0,
        overdueCount: 0,
        reopenCount: 0,
        teams: new Set<string>(),
      };
      contribMap.set(key, acc);
    }
    return acc;
  };

  const colDwellByTicket = new Map<string, number[]>();
  const colSnapshotNames = new Map<string, string>();
  const colBoardName = new Map<string, string>();
  const colHasOpenInterval = new Set<string>();
  const stageDwellTodo: number[] = [];
  const stageDwellActive: number[] = [];
  const reopenedTickets: Array<{
    id: string;
    key: string;
    title: string;
    boardId: string;
    reopenCount: number;
  }> = [];

  for (const t of scopedTickets) {
    const col = colMap.get(t.columnId);
    const cat = (col?.category as ColumnCategory) || "active";
    const teamName = teamMap.get(t.teamId)?.name || "Team";
    const tAcc = teamAccMap.get(t.teamId);
    const bAcc = boardAccMap.get(t.boardId);

    if (!t.archivedAt) {
      wipByCol.set(t.columnId, (wipByCol.get(t.columnId) || 0) + 1);
      const st = stageByTeamMap.get(t.teamId);
      if (st) st[cat]++;

      if (cat !== "done") {
        totalActiveWip++;
        if (tAcc) tAcc.activeWip++;
        if (bAcc) bAcc.activeWip++;
        const pKey = (t.priority || "none") as "urgent" | "high" | "medium" | "low" | "none";
        priorityCounts.set(pKey, (priorityCounts.get(pKey) || 0) + 1);

        const isUrgentHigh = pKey === "urgent" || pKey === "high";
        if (!t.assigneeId) {
          unassignedOpenCount++;
          if (tAcc) tAcc.unassignedCount++;
          if (bAcc) bAcc.unassignedCount++;
          if (isUrgentHigh) urgentHighUnassigned++;
        }

        const dueYmd = t.dueDate ? ymdInTimezone(new Date(t.dueDate), timezone) : null;
        const isOverdue = Boolean(dueYmd && dueYmd < todayYmd);
        const isDueSoon = Boolean(dueYmd && dueYmd >= todayYmd && dueYmd <= sevenDaysYmd);
        if (isOverdue) {
          overdueCount++;
          if (st) st.overdueCount++;
          if (tAcc) tAcc.overdueCount++;
          if (bAcc) bAcc.overdueCount++;
          if (isUrgentHigh) urgentHighOverdue++;
        } else if (isDueSoon) {
          dueSoonCount++;
        }

        if (t.updatedAt < staleCutoff) {
          staleOver14d++;
        }

        const cAcc = getContrib(t.assigneeId);
        cAcc.activeWipCount++;
        if (isOverdue) cAcc.overdueCount++;
        cAcc.teams.add(teamName);
      }
    }

    if (t.createdAt >= rangeStart && t.createdAt <= now) {
      const wk = getIsoWeekStartMondayInTz(t.createdAt, timezone);
      const slot = weeklyMap.get(wk);
      if (slot) slot.created++;
    }

    const acts = actsByTicket.get(t.id) || [];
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
    if (initialColId) colBoardName.set(initialColId, boardMap.get(t.boardId)?.name || "");

    const intervals: Array<{ columnId: string; start: Date; end: Date; isOpen: boolean }> = [];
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
    let ticketReopenEvents = 0;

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
        if (toId) colBoardName.set(toId, boardMap.get(t.boardId)?.name || "");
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
        if (toCat === "active" && !firstActiveAt) firstActiveAt = act.createdAt;
        if (toCat === "done") {
          if (wasEverDone) ticketReopenEvents++;
          wasEverDone = true;
          lastDoneEntryAt = act.createdAt;
        } else if (wasEverDone && toCat) {
          ticketReopenEvents++;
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
      intervals.push({ columnId: currentColId, start: intervalStart, end: now, isOpen: true });
    }

    const ticketColTotals = new Map<string, number>();
    let ticketTodoHrs = 0;
    let ticketActiveHrs = 0;
    let hasTodoVisit = false;
    let hasActiveVisit = false;

    for (const iv of intervals) {
      if (iv.end < rangeStart || iv.start > now) continue;
      const hrs = Math.max(0, (iv.end.getTime() - iv.start.getTime()) / 3_600_000);
      ticketColTotals.set(iv.columnId, (ticketColTotals.get(iv.columnId) || 0) + hrs);
      if (iv.isOpen) colHasOpenInterval.add(iv.columnId);
      const ivCat = colMap.get(iv.columnId)?.category;
      if (ivCat === "todo") {
        ticketTodoHrs += hrs;
        hasTodoVisit = true;
      } else if (ivCat === "active") {
        ticketActiveHrs += hrs;
        hasActiveVisit = true;
      }
    }
    for (const [cid, totalHrs] of ticketColTotals.entries()) {
      const arr = colDwellByTicket.get(cid);
      if (arr) arr.push(totalHrs);
      else colDwellByTicket.set(cid, [totalHrs]);
    }
    if (hasTodoVisit) stageDwellTodo.push(ticketTodoHrs);
    if (hasActiveVisit) stageDwellActive.push(ticketActiveHrs);

    if (!t.archivedAt && cat === "done" && lastDoneEntryAt) {
      const leadHrs = Math.max(
        0,
        (lastDoneEntryAt.getTime() - createdAct.createdAt.getTime()) / 3_600_000
      );
      const cycleHrs =
        firstActiveAt && firstActiveAt <= lastDoneEntryAt
          ? Math.max(0, (lastDoneEntryAt.getTime() - firstActiveAt.getTime()) / 3_600_000)
          : null;

      if (lastDoneEntryAt >= rangeStart && lastDoneEntryAt <= now) {
        completedCurr++;
        leadCurr.push(leadHrs);
        if (cycleHrs !== null) cycleCurr.push(cycleHrs);
        if (ticketReopenEvents > 0) {
          reopenCurr++;
          reopenedTickets.push({
            id: t.id,
            key: t.key,
            title: t.title,
            boardId: t.boardId,
            reopenCount: ticketReopenEvents,
          });
        }

        const wk = getIsoWeekStartMondayInTz(lastDoneEntryAt, timezone);
        const slot = weeklyMap.get(wk);
        if (slot) slot.completed++;

        if (tAcc) {
          tAcc.completedCount++;
          tAcc.leadHours.push(leadHrs);
          if (cycleHrs !== null) tAcc.cycleHours.push(cycleHrs);
          if (ticketReopenEvents > 0) tAcc.reopenCount++;
        }
        if (bAcc) {
          bAcc.completedCount++;
          bAcc.leadHours.push(leadHrs);
          if (cycleHrs !== null) bAcc.cycleHours.push(cycleHrs);
          if (ticketReopenEvents > 0) bAcc.reopenCount++;
        }
        const cAcc = getContrib(t.assigneeId);
        cAcc.completedCount++;
        cAcc.leadHours.push(leadHrs);
        if (cycleHrs !== null) cAcc.cycleHours.push(cycleHrs);
        if (ticketReopenEvents > 0) cAcc.reopenCount++;
        cAcc.teams.add(teamName);
      } else if (lastDoneEntryAt >= priorStart && lastDoneEntryAt < rangeStart) {
        completedPrev++;
        leadPrev.push(leadHrs);
        if (cycleHrs !== null) cyclePrev.push(cycleHrs);
      }
    }
  }

  // Over-limit columns per team & board
  let overLimitColumns = 0;
  const overLimitByTeam = new Map<string, number>();
  const overLimitByBoard = new Map<string, number>();
  for (const col of scopedCols) {
    if (col.wipLimit === null) continue;
    const cnt = wipByCol.get(col.id) || 0;
    if (cnt > col.wipLimit) {
      overLimitColumns++;
      const b = boardMap.get(col.boardId);
      if (b) {
        overLimitByBoard.set(b.id, (overLimitByBoard.get(b.id) || 0) + 1);
        overLimitByTeam.set(b.teamId, (overLimitByTeam.get(b.teamId) || 0) + 1);
        const st = stageByTeamMap.get(b.teamId);
        if (st) st.overLimitColumns++;
      }
    }
  }

  const avg = (arr: number[]) =>
    arr.length === 0 ? null : round1(arr.reduce((s, v) => s + v, 0) / arr.length);
  const med = (arr: number[]) => {
    const m = computeMedian(arr);
    return m === null ? null : round1(m);
  };

  const currCycleMed = med(cycleCurr);
  const prevCycleMed = med(cyclePrev);
  const currLeadMed = med(leadCurr);
  const prevLeadMed = med(leadPrev);

  // Activity source counts
  const sourceCounts = new Map<string, number>();
  for (const a of actsInRange) {
    const det = (a.details || {}) as Record<string, unknown>;
    const src = typeof det.source === "string" ? det.source : "api";
    sourceCounts.set(src, (sourceCounts.get(src) || 0) + 1);
  }

  // Contributor names
  const userIds = Array.from(contribMap.keys()).filter((k) => k !== "__unassigned");
  const userNames = new Map<string, string>();
  if (userIds.length > 0) {
    const uRows = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, userIds));
    for (const u of uRows) userNames.set(u.id, u.name);
  }

  const contributors = Array.from(contribMap.entries())
    .map(([key, acc]) => ({
      userId: key === "__unassigned" ? null : key,
      name: key === "__unassigned" ? "Unassigned" : userNames.get(key) || "Unknown",
      completedCount: acc.completedCount,
      medianCycleTimeHours: med(acc.cycleHours),
      medianLeadTimeHours: med(acc.leadHours),
      activeWipCount: acc.activeWipCount,
      overdueCount: acc.overdueCount,
      reopenCount: acc.reopenCount,
      teams: Array.from(acc.teams).sort(),
    }))
    .sort((a, b) => {
      if (b.completedCount !== a.completedCount) return b.completedCount - a.completedCount;
      const aC = a.medianCycleTimeHours ?? Number.POSITIVE_INFINITY;
      const bC = b.medianCycleTimeHours ?? Number.POSITIVE_INFINITY;
      if (aC !== bC) return aC - bC;
      if (b.activeWipCount !== a.activeWipCount) return b.activeWipCount - a.activeWipCount;
      return a.name.localeCompare(b.name);
    });

  const slowestColumns = Array.from(colDwellByTicket.entries())
    .map(([cid, vals]) => {
      const col = colMap.get(cid);
      const isDeleted = !col;
      const snap = colSnapshotNames.get(cid) || "Unknown";
      const bName = col ? boardMap.get(col.boardId)?.name || "" : colBoardName.get(cid) || "";
      return {
        columnId: cid,
        name: isDeleted ? `Deleted column: ${snap}` : col.name,
        boardName: bName,
        category: col ? (col.category as ColumnCategory) : null,
        isDeleted,
        avgHours: avg(vals) ?? 0,
        medianHours: med(vals) ?? 0,
        ticketCount: vals.length,
        hasOpenIntervals: colHasOpenInterval.has(cid),
      };
    })
    .sort((a, b) => b.avgHours - a.avgHours)
    .slice(0, 8);

  const teamMatrix = scopedTeams.map((tm) => {
    const tAcc = teamAccMap.get(tm.id)!;
    const teamBoards = scopedBoards
      .filter((b) => b.teamId === tm.id)
      .map((b) => {
        const bAcc = boardAccMap.get(b.id)!;
        const proj = projectMap.get(b.projectId);
        return {
          boardId: b.id,
          boardName: b.name,
          projectId: b.projectId,
          projectName: proj?.name || "",
          projectKey: proj?.key || "",
          completedCount: bAcc.completedCount,
          medianCycleTimeHours: med(bAcc.cycleHours),
          medianLeadTimeHours: med(bAcc.leadHours),
          activeWip: bAcc.activeWip,
          overLimitColumns: overLimitByBoard.get(b.id) || 0,
          overdueCount: bAcc.overdueCount,
          unassignedCount: bAcc.unassignedCount,
          reopenRatePct:
            bAcc.completedCount === 0
              ? null
              : round1((bAcc.reopenCount / bAcc.completedCount) * 100),
        };
      });

    return {
      teamId: tm.id,
      teamName: tm.name,
      completedCount: tAcc.completedCount,
      medianCycleTimeHours: med(tAcc.cycleHours),
      medianLeadTimeHours: med(tAcc.leadHours),
      activeWip: tAcc.activeWip,
      overLimitColumns: overLimitByTeam.get(tm.id) || 0,
      overdueCount: tAcc.overdueCount,
      unassignedCount: tAcc.unassignedCount,
      reopenRatePct:
        tAcc.completedCount === 0
          ? null
          : round1((tAcc.reopenCount / tAcc.completedCount) * 100),
      boards: teamBoards,
    };
  });

  const payloadWithoutEtag = {
    orgId,
    range,
    timezone,
    timezoneFallback,
    generatedAt: now.toISOString(),
    filters: {
      teamId,
      projectId,
      teams: orgTeams,
      projects: orgProjects,
    },
    definitions: ANALYTICS_DEFINITIONS,
    kpis: {
      cycleTime: {
        avgHours: avg(cycleCurr),
        medianHours: currCycleMed,
        count: cycleCurr.length,
        deltaPct: calcDeltaPct(currCycleMed, prevCycleMed),
      },
      leadTime: {
        avgHours: avg(leadCurr),
        medianHours: currLeadMed,
        count: leadCurr.length,
        deltaPct: calcDeltaPct(currLeadMed, prevLeadMed),
      },
      throughput: {
        completedCount: completedCurr,
        deltaPct: calcDeltaPct(completedCurr, completedPrev),
        reopenCount: reopenCurr,
        reopenRatePct:
          completedCurr === 0 ? null : round1((reopenCurr / completedCurr) * 100),
      },
      wip: {
        totalActiveWip,
        overLimitColumns,
      },
      schedule: {
        overdueCount,
        dueSoonCount,
      },
      hygiene: {
        unassignedOpenCount,
        incompleteHistoryCount,
      },
    },
    deliveryFlow: {
      weekly: weekOrder.map((wk) => ({
        weekStart: wk,
        created: weeklyMap.get(wk)?.created || 0,
        completed: weeklyMap.get(wk)?.completed || 0,
      })),
      stageByTeam: scopedTeams.map((tm) => {
        const st = stageByTeamMap.get(tm.id)!;
        return {
          teamId: tm.id,
          teamName: tm.name,
          ...st,
        };
      }),
    },
    teamMatrix,
    bottlenecks: {
      stageDwell: [
        {
          stage: "todo" as const,
          avgHours: avg(stageDwellTodo) ?? 0,
          medianHours: med(stageDwellTodo) ?? 0,
          ticketCount: stageDwellTodo.length,
        },
        {
          stage: "active" as const,
          avgHours: avg(stageDwellActive) ?? 0,
          medianHours: med(stageDwellActive) ?? 0,
          ticketCount: stageDwellActive.length,
        },
      ],
      slowestColumns,
      priorityBreakdown: (["urgent", "high", "medium", "low", "none"] as const).map((p) => ({
        priority: p,
        count: priorityCounts.get(p) || 0,
      })),
      risk: {
        urgentHighOverdue,
        urgentHighUnassigned,
        staleOver14d,
      },
    },
    engineeringActivity: {
      bySource: Array.from(sourceCounts.entries())
        .map(([source, count]) => ({ source, count }))
        .sort((a, b) => b.count - a.count),
      commentsInRange,
      linksInRange,
      topReopenedTickets: reopenedTickets
        .sort((a, b) => b.reopenCount - a.reopenCount)
        .slice(0, 8),
    },
    contributors,
  };

  const etag = `"${crypto
    .createHash("sha1")
    .update(JSON.stringify({ ...payloadWithoutEtag, generatedAt: undefined }))
    .digest("hex")}"`;

  const result: OrgAnalyticsResult = { ...payloadWithoutEtag, etag };
  orgAnalyticsCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: result });
  return result;
}

function csvCell(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? "" : String(v);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function formatOrgAnalyticsCsv(data: OrgAnalyticsResult): string {
  const lines: string[] = [];
  lines.push("Section,Name,Completed,Median Cycle Hours,Median Lead Hours,Active WIP,Overdue,Over-WIP Columns,Reopen Rate %");
  for (const tm of data.teamMatrix) {
    lines.push(
      [
        "Team",
        tm.teamName,
        tm.completedCount,
        tm.medianCycleTimeHours,
        tm.medianLeadTimeHours,
        tm.activeWip,
        tm.overdueCount,
        tm.overLimitColumns,
        tm.reopenRatePct,
      ]
        .map(csvCell)
        .join(",")
    );
    for (const b of tm.boards) {
      lines.push(
        [
          "Board",
          `${tm.teamName} / ${b.projectKey} - ${b.boardName}`,
          b.completedCount,
          b.medianCycleTimeHours,
          b.medianLeadTimeHours,
          b.activeWip,
          b.overdueCount,
          b.overLimitColumns,
          b.reopenRatePct,
        ]
          .map(csvCell)
          .join(",")
      );
    }
  }
  for (const c of data.contributors) {
    lines.push(
      [
        "Contributor",
        c.name,
        c.completedCount,
        c.medianCycleTimeHours,
        c.medianLeadTimeHours,
        c.activeWipCount,
        c.overdueCount,
        "",
        c.completedCount === 0 ? "" : round1((c.reopenCount / c.completedCount) * 100),
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return lines.join("\n") + "\n";
}
