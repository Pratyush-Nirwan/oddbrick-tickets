import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { revokePersonalApiToken } from "@/lib/api-tokens";
import { recordAuditLog } from "@/lib/audit-log";

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { id } = await params;

    const deleted = await revokePersonalApiToken(auth.user.id, id);

    await recordAuditLog({
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "system.settings.updated",
      targetType: "personal_access_token",
      targetId: id,
      req,
      metadata: { operation: "token_revoked", name: deleted.name },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

