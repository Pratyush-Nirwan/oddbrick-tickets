import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { boards, columns, inboundGitWebhooks } from "@/db/schema";
import { handleApiError } from "@/lib/http";
import { requireAdminAuth } from "@/lib/system";
import { AppError, NotFoundError } from "@/lib/errors";
import { recordAuditLog } from "@/lib/audit-log";
import { createInboundGitWebhook } from "@/lib/inbound-git-webhooks";

export async function GET(req: NextRequest) {
  try {
    await ensureMigrated();
    const { orgId } = await requireAdminAuth(req);

    const [hooks, orgBoards] = await Promise.all([
      db
        .select({
          id: inboundGitWebhooks.id,
          orgId: inboundGitWebhooks.orgId,
          boardId: inboundGitWebhooks.boardId,
          provider: inboundGitWebhooks.provider,
          name: inboundGitWebhooks.name,
          autoTransition: inboundGitWebhooks.autoTransition,
          reviewColumnId: inboundGitWebhooks.reviewColumnId,
          doneColumnId: inboundGitWebhooks.doneColumnId,
          enabled: inboundGitWebhooks.enabled,
          createdAt: inboundGitWebhooks.createdAt,
        })
        .from(inboundGitWebhooks)
        .where(eq(inboundGitWebhooks.orgId, orgId))
        .orderBy(desc(inboundGitWebhooks.createdAt)),
      db
        .select({ id: boards.id, name: boards.name })
        .from(boards)
        .where(eq(boards.orgId, orgId)),
    ]);

    const boardCols = await db
      .select({ id: columns.id, boardId: columns.boardId, name: columns.name })
      .from(columns);

    return NextResponse.json({ webhooks: hooks, boards: orgBoards, columns: boardCols });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureMigrated();
    const { auth, orgId } = await requireAdminAuth(req);
    const body = await req.json();

    const provider = body.provider === "gitlab" ? "gitlab" : "github";
    const result = await createInboundGitWebhook({
      orgId,
      boardId: String(body.boardId || ""),
      provider,
      name: String(body.name || ""),
      secret: typeof body.secret === "string" ? body.secret : undefined,
      autoTransition: Boolean(body.autoTransition),
      reviewColumnId: typeof body.reviewColumnId === "string" ? body.reviewColumnId : null,
      doneColumnId: typeof body.doneColumnId === "string" ? body.doneColumnId : null,
      createdById: auth.user.id,
    });

    await recordAuditLog({
      orgId,
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "system.settings.updated",
      targetType: "inbound_git_webhook",
      targetId: result.webhook.id,
      req,
      metadata: { provider, name: result.webhook.name },
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    await ensureMigrated();
    const { auth, orgId } = await requireAdminAuth(req);
    const body = await req.json();
    const id = String(body.id || "");
    if (!id) throw new AppError("Webhook id is required", 400, "INVALID_INPUT");

    const updates: Record<string, unknown> = {};
    if (typeof body.enabled === "boolean") updates.enabled = body.enabled;
    if (typeof body.autoTransition === "boolean") updates.autoTransition = body.autoTransition;

    const [updated] = await db
      .update(inboundGitWebhooks)
      .set(updates)
      .where(and(eq(inboundGitWebhooks.id, id), eq(inboundGitWebhooks.orgId, orgId)))
      .returning({
        id: inboundGitWebhooks.id,
        enabled: inboundGitWebhooks.enabled,
        autoTransition: inboundGitWebhooks.autoTransition,
      });

    if (!updated) throw new NotFoundError("Inbound webhook not found");

    await recordAuditLog({
      orgId,
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "system.settings.updated",
      targetType: "inbound_git_webhook",
      targetId: id,
      req,
      metadata: updates,
    });

    return NextResponse.json({ webhook: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await ensureMigrated();
    const { auth, orgId } = await requireAdminAuth(req);
    const id = req.nextUrl.searchParams.get("id") || "";
    if (!id) throw new AppError("Webhook id is required", 400, "INVALID_INPUT");

    const deleted = await db
      .delete(inboundGitWebhooks)
      .where(and(eq(inboundGitWebhooks.id, id), eq(inboundGitWebhooks.orgId, orgId)))
      .returning({ id: inboundGitWebhooks.id });

    if (deleted.length === 0) throw new NotFoundError("Inbound webhook not found");

    await recordAuditLog({
      orgId,
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "system.settings.updated",
      targetType: "inbound_git_webhook",
      targetId: id,
      req,
      metadata: { deleted: true },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

