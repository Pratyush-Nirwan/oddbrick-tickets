import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { createPersonalApiToken, listPersonalApiTokens } from "@/lib/api-tokens";
import { recordAuditLog } from "@/lib/audit-log";
import type { ApiTokenScope } from "@/db/schema";

export async function GET(req: NextRequest) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req, { skipCsrf: true });
    const tokens = await listPersonalApiTokens(auth.user.id);
    return NextResponse.json({ tokens });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const body = await req.json();

    const scopes: ApiTokenScope[] = Array.isArray(body.scopes)
      ? body.scopes.filter((s: unknown): s is ApiTokenScope => s === "read" || s === "write")
      : ["read"];

    const expiresInDays =
      body.expiresInDays === null
        ? null
        : typeof body.expiresInDays === "number"
        ? body.expiresInDays
        : 90;

    const result = await createPersonalApiToken({
      userId: auth.user.id,
      name: String(body.name || ""),
      scopes,
      expiresInDays,
    });

    await recordAuditLog({
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "system.settings.updated",
      targetType: "personal_access_token",
      targetId: result.token.id,
      req,
      metadata: { operation: "token_created", name: result.token.name, scopes },
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

