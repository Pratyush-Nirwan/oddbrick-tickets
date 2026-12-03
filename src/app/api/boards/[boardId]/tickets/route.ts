import { NextRequest, NextResponse } from "next/server";
import { and, asc, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { columns, tickets, users, type TicketPriority } from "@/db/schema";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { requireBoardRole } from "@/lib/rbac";
import { createTicket } from "@/lib/tickets";
import { getTicketMetaCounts } from "@/lib/dependencies-subtasks";

const PRIORITY_RANK_SQL = sql<number>`CASE ${tickets.priority}
  WHEN 'urgent' THEN 0
  WHEN 'high' THEN 1
  WHEN 'medium' THEN 2
  WHEN 'low' THEN 3
  ELSE 4
END`;

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ boardId: string }> }
) {
  try {
    const auth = await requireRequestAuth(req);
    const { boardId } = await context.params;
    await requireBoardRole(auth.user.id, boardId, "viewer");

    const sp = req.nextUrl.searchParams;
    const sort = sp.get("sort") || "default";
    const dir = sp.get("dir") === "desc" ? "desc" : "asc";
    const priority = sp.get("priority")?.trim() || "";
    const assignee = sp.get("assignee")?.trim() || "";
    const label = sp.get("label")?.trim() || "";
    const columnId = sp.get("columnId")?.trim() || "";
    const sprintId = sp.get("sprintId")?.trim() || "";
    const search = sp.get("search")?.trim() || "";

    const rawLimit = Number(sp.get("limit") || "50");
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.trunc(rawLimit))) : 50;
    const rawOffset = Number(sp.get("offset") || "0");
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;

    const conditions = [eq(tickets.boardId, boardId), isNull(tickets.archivedAt)];

    if (priority) {
      conditions.push(eq(tickets.priority, priority as TicketPriority));
    }
    if (columnId) {
      conditions.push(eq(tickets.columnId, columnId));
    }
    if (sprintId) {
      if (sprintId === "none") {
        conditions.push(isNull(tickets.sprintId));
      } else {
        conditions.push(eq(tickets.sprintId, sprintId));
      }
    }
    if (assignee) {
      const lower = assignee.toLowerCase();
      if (lower === "unassigned") {
        conditions.push(isNull(tickets.assigneeId));
      } else if (lower === "me") {
        conditions.push(eq(tickets.assigneeId, auth.user.id));
      } else {
        conditions.push(
          or(
            eq(tickets.assigneeId, assignee),
            ilike(users.name, `%${assignee}%`),
            ilike(users.email, `%${assignee}%`)
          )!
        );
      }
    }
    if (label) {
      conditions.push(
        sql`EXISTS (
          SELECT 1 FROM unnest(${tickets.labels}) AS lbl
          WHERE lower(lbl) = lower(${label})
        )`
      );
    }
    if (search) {
      conditions.push(
        or(ilike(tickets.key, `%${search}%`), ilike(tickets.title, `%${search}%`))!
      );
    }

    const whereClause = and(...conditions);

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(tickets)
      .leftJoin(users, eq(tickets.assigneeId, users.id))
      .where(whereClause);

    const orderDir = dir === "desc" ? desc : asc;
    const orderByClauses = (() => {
      switch (sort) {
        case "key":
          return [orderDir(tickets.number)];
        case "title":
          return [orderDir(sql`lower(${tickets.title})`), asc(tickets.number)];
        case "status":
          return [orderDir(columns.position), asc(tickets.position), asc(tickets.number)];
        case "priority":
          return [orderDir(PRIORITY_RANK_SQL), asc(tickets.number)];
        case "assignee":
          return [
            dir === "desc"
              ? sql`lower(coalesce(${users.name}, '')) DESC`
              : sql`lower(coalesce(${users.name}, 'zzzzzz')) ASC`,
            asc(tickets.number),
          ];
        case "dueDate":
          return [
            dir === "desc"
              ? sql`${tickets.dueDate} DESC NULLS LAST`
              : sql`${tickets.dueDate} ASC NULLS LAST`,
            asc(tickets.number),
          ];
        case "updated":
          return [orderDir(tickets.updatedAt), asc(tickets.number)];
        default:
          return [
            orderDir(columns.position),
            orderDir(tickets.position),
            asc(tickets.number),
          ];
      }
    })();

    const rows = await db
      .select({
        id: tickets.id,
        orgId: tickets.orgId,
        teamId: tickets.teamId,
        projectId: tickets.projectId,
        boardId: tickets.boardId,
        columnId: tickets.columnId,
        columnName: columns.name,
        columnColor: columns.color,
        columnPosition: columns.position,
        columnCategory: columns.category,
        number: tickets.number,
        key: tickets.key,
        title: tickets.title,
        description: tickets.description,
        priority: tickets.priority,
        labels: tickets.labels,
        assigneeId: tickets.assigneeId,
        assigneeName: users.name,
        assigneeEmail: users.email,
        reporterId: tickets.reporterId,
        dueDate: tickets.dueDate,
        sprintId: tickets.sprintId,
        position: tickets.position,
        createdAt: tickets.createdAt,
        updatedAt: tickets.updatedAt,
      })
      .from(tickets)
      .innerJoin(columns, eq(tickets.columnId, columns.id))
      .leftJoin(users, eq(tickets.assigneeId, users.id))
      .where(whereClause)
      .orderBy(...orderByClauses)
      .limit(limit)
      .offset(offset);

    const metaCounts = await getTicketMetaCounts(rows.map((r) => r.id));
    const enrichedRows = rows.map((r) => ({
      ...r,
      blockedByCount: metaCounts[r.id]?.blockedByCount || 0,
      subtaskTotal: metaCounts[r.id]?.subtaskTotal || 0,
      subtaskCompleted: metaCounts[r.id]?.subtaskCompleted || 0,
    }));

    return NextResponse.json({
      tickets: enrichedRows,
      total,
      offset,
      limit,
      hasMore: offset + rows.length < total,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ boardId: string }> }
) {
  try {
    const auth = await requireRequestAuth(req);
    const { boardId } = await context.params;
    const body = await req.json();
    const ticket = await createTicket(auth.user.id, boardId, {
      columnId: body.columnId ? String(body.columnId) : undefined,
      title: String(body.title || ""),
      description: body.description ? String(body.description) : undefined,
      priority: (body.priority || "medium") as TicketPriority,
      labels: Array.isArray(body.labels) ? body.labels.map(String) : [],
      assigneeId: body.assigneeId ? String(body.assigneeId) : null,
      dueDate: body.dueDate ? new Date(body.dueDate) : null,
    });
    return NextResponse.json({ ticket }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

