import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { savedViews } from "@/db/schema";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { NotFoundError } from "@/lib/errors";

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ viewId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { viewId } = await params;

    const deleted = await db
      .delete(savedViews)
      .where(and(eq(savedViews.id, viewId), eq(savedViews.userId, auth.user.id)))
      .returning();

    if (deleted.length === 0) {
      throw new NotFoundError("Saved view not found");
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
