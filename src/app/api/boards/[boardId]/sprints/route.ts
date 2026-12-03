import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { createSprint, listBoardSprints } from "@/lib/sprints";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ boardId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req, { skipCsrf: true });
    const { boardId } = await params;
    const sprints = await listBoardSprints(auth.user.id, boardId);
    return NextResponse.json({ sprints });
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

    const sprint = await createSprint(auth.user.id, boardId, {
      name: String(body.name || ""),
      goal: typeof body.goal === "string" ? body.goal : undefined,
      status:
        body.status === "active" || body.status === "completed" || body.status === "upcoming"
          ? body.status
          : undefined,
      startDate: body.startDate ?? null,
      endDate: body.endDate ?? null,
    });

    return NextResponse.json({ sprint }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
