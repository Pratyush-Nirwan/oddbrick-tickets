import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { completeSprint } from "@/lib/sprints";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ sprintId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { sprintId } = await params;
    const body = await req.json().catch(() => ({}));

    const result = await completeSprint(auth.user.id, sprintId, {
      rolloverTargetSprintId:
        typeof body.rolloverTargetSprintId === "string" && body.rolloverTargetSprintId
          ? body.rolloverTargetSprintId
          : null,
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
