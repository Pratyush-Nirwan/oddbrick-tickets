import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { getSprintBurndownAndVelocity } from "@/lib/sprints";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ boardId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req, { skipCsrf: true });
    const { boardId } = await params;
    const sprintId = req.nextUrl.searchParams.get("sprintId") || undefined;
    const metrics = await getSprintBurndownAndVelocity(auth.user.id, boardId, sprintId);
    return NextResponse.json(metrics);
  } catch (err) {
    return handleApiError(err);
  }
}
