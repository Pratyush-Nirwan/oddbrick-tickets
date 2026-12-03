import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import {
  deleteTicketSubtask,
  updateTicketSubtask,
} from "@/lib/dependencies-subtasks";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ ticketId: string; subtaskId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { ticketId, subtaskId } = await params;
    const body = await req.json();

    const subtask = await updateTicketSubtask(auth.user.id, ticketId, subtaskId, {
      title: typeof body.title === "string" ? body.title : undefined,
      completed: typeof body.completed === "boolean" ? body.completed : undefined,
      position: typeof body.position === "number" ? body.position : undefined,
    });

    return NextResponse.json({ subtask });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ ticketId: string; subtaskId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { ticketId, subtaskId } = await params;

    const res = await deleteTicketSubtask(auth.user.id, ticketId, subtaskId);
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
