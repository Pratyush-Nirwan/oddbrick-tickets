import { NextRequest, NextResponse } from "next/server";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  boards,
  columns,
  projects,
  teams,
  tickets,
  ticketWatchers,
} from "@/db/schema";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { getAccessibleTeamIds, getEffectiveTeamRole } from "@/lib/rbac";
import { getSystemSetting } from "@/lib/settings";
import { isValidIanaTimezone } from "@/lib/analytics/definitions";

export type MyWorkTab = "assigned" | "watching" | "created" | "overdue" | "due_soon";

function ymdInTimezone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function addDaysUtc(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireRequestAuth(req);
    const sp = req.nextUrl.searchParams;
    const rawTab = sp.get("tab") || "assigned";
    const tab: MyWorkTab =
      rawTab === "watching" ||
      rawTab === "created" ||
      rawTab === "overdue" ||
      rawTab === "due_soon"
        ? rawTab
        : "assigned";

    const rawLimit = Number(sp.get("limit") || "50");
    const limit = Number.isFinite(rawLimit)
      ? Math.min(100, Math.max(1, Math.trunc(rawLimit)))
      : 50;
    const rawOffset = Number(sp.get("offset") || "0");
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;

    const appearance = await getSystemSetting("appearance");
    const configuredTz = appearance.timezone || "UTC";
    const timezoneValid = isValidIanaTimezone(configuredTz);
    const timezone = timezoneValid ? configuredTz : "UTC";
    const timezoneFallback = !timezoneValid;

    const accessibleTeamIds = await getAccessibleTeamIds(auth.user.id);
    if (accessibleTeamIds.length === 0) {
      return NextResponse.json({
        tickets: [],
        counts: { assigned: 0, watching: 0, created: 0, overdue: 0, due_soon: 0 },
        total: 0,
        hasMore: false,
        timezone,
        timezoneFallback,
      });
    }

    const now = new Date();
    const todayYmd = ymdInTimezone(now, timezone);
    const sevenDaysYmd = ymdInTimezone(addDaysUtc(now, 7), timezone);

    const dueYmdExpr = sql<string>`to_char((${tickets.dueDate} AT TIME ZONE ${timezone}), 'YYYY-MM-DD')`;

    const baseVisible = and(
      inArray(tickets.teamId, accessibleTeamIds),
      isNull(tickets.archivedAt)
    );

    const watchedRows = await db
      .select({ ticketId: ticketWatchers.ticketId })
      .from(ticketWatchers)
      .where(eq(ticketWatchers.userId, auth.user.id));
    const watchedSet = new Set(watchedRows.map((w) => w.ticketId));

    const [{ assignedCount, createdCount, overdueCount, dueSoonCount, watchingCount }] =
      await db
        .select({
          assignedCount: sql<number>`count(*) FILTER (WHERE ${tickets.assigneeId} = ${auth.user.id} AND ${columns.category} <> 'done')::int`,
          createdCount: sql<number>`count(*) FILTER (WHERE ${tickets.reporterId} = ${auth.user.id})::int`,
          overdueCount: sql<number>`count(*) FILTER (WHERE ${tickets.assigneeId} = ${auth.user.id} AND ${columns.category} <> 'done' AND ${tickets.dueDate} IS NOT NULL AND ${dueYmdExpr} < ${todayYmd})::int`,
          dueSoonCount: sql<number>`count(*) FILTER (WHERE ${tickets.assigneeId} = ${auth.user.id} AND ${columns.category} <> 'done' AND ${tickets.dueDate} IS NOT NULL AND ${dueYmdExpr} >= ${todayYmd} AND ${dueYmdExpr} <= ${sevenDaysYmd})::int`,
          watchingCount: sql<number>`count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM ticket_watchers tw
            WHERE tw.ticket_id = ${tickets.id} AND tw.user_id = ${auth.user.id}
          ))::int`,
        })
        .from(tickets)
        .innerJoin(columns, eq(tickets.columnId, columns.id))
        .where(baseVisible);

    const tabCondition = (() => {
      switch (tab) {
        case "watching":
          return sql`EXISTS (
            SELECT 1 FROM ticket_watchers tw
            WHERE tw.ticket_id = ${tickets.id} AND tw.user_id = ${auth.user.id}
          )`;
        case "created":
          return eq(tickets.reporterId, auth.user.id);
        case "overdue":
          return and(
            eq(tickets.assigneeId, auth.user.id),
            ne(columns.category, "done"),
            isNotNull(tickets.dueDate),
            sql`${dueYmdExpr} < ${todayYmd}`
          );
        case "due_soon":
          return and(
            eq(tickets.assigneeId, auth.user.id),
            ne(columns.category, "done"),
            isNotNull(tickets.dueDate),
            sql`${dueYmdExpr} >= ${todayYmd}`,
            sql`${dueYmdExpr} <= ${sevenDaysYmd}`
          );
        default:
          return and(eq(tickets.assigneeId, auth.user.id), ne(columns.category, "done"));
      }
    })();

    const whereClause = and(baseVisible, tabCondition);

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(tickets)
      .innerJoin(columns, eq(tickets.columnId, columns.id))
      .where(whereClause);

    const rows = await db
      .select({
        id: tickets.id,
        key: tickets.key,
        title: tickets.title,
        priority: tickets.priority,
        labels: tickets.labels,
        dueDate: tickets.dueDate,
        boardId: boards.id,
        boardName: boards.name,
        projectId: projects.id,
        projectKey: projects.key,
        projectName: projects.name,
        teamId: teams.id,
        teamName: teams.name,
        columnId: columns.id,
        columnName: columns.name,
        columnColor: columns.color,
        columnCategory: columns.category,
        updatedAt: tickets.updatedAt,
      })
      .from(tickets)
      .innerJoin(columns, eq(tickets.columnId, columns.id))
      .innerJoin(boards, eq(tickets.boardId, boards.id))
      .innerJoin(projects, eq(tickets.projectId, projects.id))
      .innerJoin(teams, eq(tickets.teamId, teams.id))
      .where(whereClause)
      .orderBy(
        tab === "overdue" || tab === "due_soon"
          ? asc(tickets.dueDate)
          : desc(tickets.updatedAt),
        asc(tickets.number)
      )
      .limit(limit)
      .offset(offset);

    const roleByTeam = new Map<string, string>();
    const uniqueTeamIds = Array.from(new Set(rows.map((r) => r.teamId)));
    await Promise.all(
      uniqueTeamIds.map(async (tid) => {
        try {
          const r = await getEffectiveTeamRole(auth.user.id, tid);
          roleByTeam.set(tid, r.role);
        } catch {
          roleByTeam.set(tid, "viewer");
        }
      })
    );

    const enriched = rows.map((r) => {
      const dueYmd = r.dueDate ? ymdInTimezone(new Date(r.dueDate), timezone) : null;
      const notDone = r.columnCategory !== "done";
      return {
        ...r,
        isOverdue: Boolean(notDone && dueYmd && dueYmd < todayYmd),
        isDueSoon: Boolean(notDone && dueYmd && dueYmd >= todayYmd && dueYmd <= sevenDaysYmd),
        isWatching: watchedSet.has(r.id),
        effectiveRole: roleByTeam.get(r.teamId) || "viewer",
      };
    });

    return NextResponse.json({
      tickets: enriched,
      counts: {
        assigned: assignedCount,
        watching: watchingCount,
        created: createdCount,
        overdue: overdueCount,
        due_soon: dueSoonCount,
      },
      total,
      hasMore: offset + rows.length < total,
      timezone,
      timezoneFallback,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
