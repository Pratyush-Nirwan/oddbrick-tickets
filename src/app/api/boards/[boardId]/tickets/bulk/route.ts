import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { tickets, type TicketPriority } from "@/db/schema";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { AppError } from "@/lib/errors";
import { requireBoardRole } from "@/lib/rbac";
import { archiveTicket, moveTicket, updateTicket } from "@/lib/tickets";
import { assignTicketToSprint } from "@/lib/sprints";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ boardId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { boardId } = await params;
    await requireBoardRole(auth.user.id, boardId, "member");

    const body = await req.json();
    const rawIds: string[] = Array.isArray(body.ticketIds)
      ? body.ticketIds.map((v: unknown) => String(v))
      : [];
    const ticketIds: string[] = Array.from(new Set(rawIds.filter(Boolean))).slice(0, 100);
    const action = String(body.action || "");

    if (ticketIds.length === 0) {
      throw new AppError("At least one ticketId is required", 400, "INVALID_INPUT");
    }

    const boardRows = await db
      .select({ id: tickets.id, labels: tickets.labels })
      .from(tickets)
      .where(
        and(
          eq(tickets.boardId, boardId),
          inArray(tickets.id, ticketIds),
          isNull(tickets.archivedAt)
        )
      );

    if (boardRows.length !== ticketIds.length) {
      throw new AppError(
        "One or more tickets do not belong to this board or are archived",
        400,
        "INVALID_TICKET_SELECTION"
      );
    }

    const labelMap = new Map(boardRows.map((r) => [r.id, r.labels || []]));
    let updatedCount = 0;

    for (const id of ticketIds) {
      switch (action) {
        case "move": {
          const targetColumnId = String(body.columnId || "");
          if (!targetColumnId) throw new AppError("columnId is required", 400, "INVALID_INPUT");
          await moveTicket(auth.user.id, id, { targetColumnId, source: "api" });
          break;
        }
        case "assign": {
          const assigneeId = body.assigneeId ? String(body.assigneeId) : null;
          await updateTicket(auth.user.id, id, { assigneeId, source: "api" });
          break;
        }
        case "priority": {
          const priority = String(body.priority || "") as TicketPriority;
          await updateTicket(auth.user.id, id, { priority, source: "api" });
          break;
        }
        case "label": {
          const label = String(body.label || "").trim();
          if (!label) throw new AppError("label is required", 400, "INVALID_INPUT");
          const current = labelMap.get(id) || [];
          const nextLabels = Array.from(new Set([...current, label]));
          await updateTicket(auth.user.id, id, { labels: nextLabels, source: "api" });
          break;
        }
        case "sprint": {
          const sprintId = body.sprintId ? String(body.sprintId) : null;
          await assignTicketToSprint(auth.user.id, id, sprintId);
          break;
        }
        case "archive": {
          await archiveTicket(auth.user.id, id, "api");
          break;
        }
        default:
          throw new AppError(`Unsupported bulk action: ${action}`, 400, "INVALID_BULK_ACTION");
      }
      updatedCount++;
    }

    return NextResponse.json({ ok: true, updatedCount, action });
  } catch (err) {
    return handleApiError(err);
  }
}
