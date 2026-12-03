import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { userPasskeys } from "@/db/schema";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { AppError, NotFoundError } from "@/lib/errors";
import { recordAuditLog } from "@/lib/audit-log";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { id } = await params;
    const body = await req.json();
    const name = String(body.name || "").trim().slice(0, 80);

    if (!name) {
      throw new AppError("Passkey name is required", 400, "INVALID_NAME");
    }

    const updated = await db
      .update(userPasskeys)
      .set({ name })
      .where(and(eq(userPasskeys.id, id), eq(userPasskeys.userId, auth.user.id)))
      .returning({
        id: userPasskeys.id,
        name: userPasskeys.name,
        coseAlg: userPasskeys.coseAlg,
        lastUsedAt: userPasskeys.lastUsedAt,
        createdAt: userPasskeys.createdAt,
      });

    if (updated.length === 0) {
      throw new NotFoundError("Passkey not found");
    }

    await recordAuditLog({
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "passkey.renamed",
      targetType: "passkey",
      targetId: id,
      req,
      metadata: { name },
    });

    return NextResponse.json({ passkey: updated[0] });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { id } = await params;

    const deleted = await db
      .delete(userPasskeys)
      .where(and(eq(userPasskeys.id, id), eq(userPasskeys.userId, auth.user.id)))
      .returning({ id: userPasskeys.id, name: userPasskeys.name });

    if (deleted.length === 0) {
      throw new NotFoundError("Passkey not found");
    }

    await recordAuditLog({
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "passkey.removed",
      targetType: "passkey",
      targetId: id,
      req,
      metadata: { name: deleted[0].name },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
