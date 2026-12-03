import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { deleteSprint, updateSprint } from "@/lib/sprints";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ sprintId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { sprintId } = await params;
    const body = await req.json();

    const sprint = await updateSprint(auth.user.id, sprintId, {
      name: typeof body.name === "string" ? body.name : undefined,
      goal: typeof body.goal === "string" ? body.goal : undefined,
      status:
        body.status === "active" || body.status === "completed" || body.status === "upcoming"
          ? body.status
          : undefined,
      startDate: body.startDate !== undefined ? body.startDate : undefined,
      endDate: body.endDate !== undefined ? body.endDate : undefined,
    });

    return NextResponse.json({ sprint });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ sprintId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { sprintId } = await params;
    const res = await deleteSprint(auth.user.id, sprintId);
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
