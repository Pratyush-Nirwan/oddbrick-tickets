import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import {
  createRecurringTicket,
  deleteRecurringTicket,
  listRecurringTickets,
  toggleRecurringTicket,
} from "@/lib/templates-recurring";
import type { RecurringCadence, TicketPriority } from "@/db/schema";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ boardId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req, { skipCsrf: true });
    const { boardId } = await params;
    const schedules = await listRecurringTickets(auth.user.id, boardId);
    return NextResponse.json({ schedules });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ boardId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { boardId } = await params;
    const body = await req.json();

    const cadence: RecurringCadence =
      body.cadence === "daily" || body.cadence === "monthly" ? body.cadence : "weekly";

    const schedule = await createRecurringTicket(auth.user.id, boardId, {
      name: String(body.name || ""),
      columnId: typeof body.columnId === "string" ? body.columnId : undefined,
      templateId: typeof body.templateId === "string" ? body.templateId : null,
      title: String(body.title || ""),
      description: typeof body.description === "string" ? body.description : "",
      priority: (body.priority || "medium") as TicketPriority,
      labels: Array.isArray(body.labels) ? body.labels.map(String) : [],
      assigneeId: typeof body.assigneeId === "string" ? body.assigneeId : null,
      cadence,
      intervalValue: typeof body.intervalValue === "number" ? body.intervalValue : 1,
      nextRunAt: body.nextRunAt ? String(body.nextRunAt) : undefined,
      enabled: typeof body.enabled === "boolean" ? body.enabled : true,
    });

    return NextResponse.json({ schedule }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ boardId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { boardId } = await params;
    const body = await req.json();

    const schedule = await toggleRecurringTicket(
      auth.user.id,
      boardId,
      String(body.recurringId || ""),
      Boolean(body.enabled)
    );
    return NextResponse.json({ schedule });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ boardId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { boardId } = await params;
    const recurringId = req.nextUrl.searchParams.get("recurringId") || "";
    const res = await deleteRecurringTicket(auth.user.id, boardId, recurringId);
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
