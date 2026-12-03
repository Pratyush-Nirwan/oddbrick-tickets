import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { savedViews } from "@/db/schema";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { AppError } from "@/lib/errors";
import { requireOrgMember } from "@/lib/rbac";

export async function GET(req: NextRequest) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req, { skipCsrf: true });
    const orgId = req.nextUrl.searchParams.get("orgId") || "";
    if (!orgId) {
      throw new AppError("orgId is required", 400, "INVALID_INPUT");
    }
    await requireOrgMember(auth.user.id, orgId);

    const views = await db
      .select()
      .from(savedViews)
      .where(and(eq(savedViews.userId, auth.user.id), eq(savedViews.orgId, orgId)))
      .orderBy(asc(savedViews.position), asc(savedViews.createdAt));

    return NextResponse.json({ views });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const body = await req.json();

    const orgId = String(body.orgId || "");
    const boardId = body.boardId ? String(body.boardId) : null;
    const name = String(body.name || "").trim();
    const query =
      body.query && typeof body.query === "object"
        ? (body.query as Record<string, unknown>)
        : {};

    if (!orgId || !name) {
      throw new AppError("orgId and name are required", 400, "INVALID_INPUT");
    }
    await requireOrgMember(auth.user.id, orgId);

    const [view] = await db
      .insert(savedViews)
      .values({
        orgId,
        boardId,
        userId: auth.user.id,
        name: name.slice(0, 80),
        query,
        pinned: body.pinned !== undefined ? Boolean(body.pinned) : true,
      })
      .returning();

    return NextResponse.json({ view }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
