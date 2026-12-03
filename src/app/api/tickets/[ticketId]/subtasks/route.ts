import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { createTicketSubtask, listTicketSubtasks } from "@/lib/dependencies-subtasks";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req, { skipCsrf: true });
    const { ticketId } = await params;
    const subtasks = await listTicketSubtasks(auth.user.id, ticketId);
    return NextResponse.json({ subtasks });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { ticketId } = await params;
    const body = await req.json();

    const subtask = await createTicketSubtask(
      auth.user.id,
      ticketId,
      String(body.title || "")
    );

    return NextResponse.json({ subtask }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
