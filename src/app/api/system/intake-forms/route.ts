import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { boards, columns, intakeForms, type TicketPriority } from "@/db/schema";
import { handleApiError } from "@/lib/http";
import { requireAdminAuth } from "@/lib/system";
import { AppError, NotFoundError } from "@/lib/errors";
import { recordAuditLog } from "@/lib/audit-log";
import { createIntakeForm } from "@/lib/intake-forms";

export async function GET(req: NextRequest) {
  try {
    await ensureMigrated();
    const { orgId } = await requireAdminAuth(req);

    const [forms, orgBoards] = await Promise.all([
      db
        .select({
          id: intakeForms.id,
          orgId: intakeForms.orgId,
          boardId: intakeForms.boardId,
          columnId: intakeForms.columnId,
          slug: intakeForms.slug,
          title: intakeForms.title,
          description: intakeForms.description,
          defaultPriority: intakeForms.defaultPriority,
          labels: intakeForms.labels,
          enabled: intakeForms.enabled,
          createdAt: intakeForms.createdAt,
        })
        .from(intakeForms)
        .where(eq(intakeForms.orgId, orgId))
        .orderBy(desc(intakeForms.createdAt)),
      db.select({ id: boards.id, name: boards.name }).from(boards).where(eq(boards.orgId, orgId)),
    ]);

    const cols = await db
      .select({ id: columns.id, boardId: columns.boardId, name: columns.name })
      .from(columns);

    return NextResponse.json({ forms, boards: orgBoards, columns: cols });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureMigrated();
    const { auth, orgId } = await requireAdminAuth(req);
    const body = await req.json();

    const result = await createIntakeForm({
      orgId,
      boardId: String(body.boardId || ""),
      columnId: String(body.columnId || ""),
      slug: String(body.slug || ""),
      title: String(body.title || ""),
      description: typeof body.description === "string" ? body.description : "",
      defaultPriority: (body.defaultPriority || "medium") as TicketPriority,
      labels: Array.isArray(body.labels) ? body.labels.map(String) : [],
      createdById: auth.user.id,
    });

    await recordAuditLog({
      orgId,
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "system.settings.updated",
      targetType: "intake_form",
      targetId: result.form.id,
      req,
      metadata: { slug: result.form.slug, title: result.form.title },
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
    if (!id) throw new AppError("Intake form id is required", 400, "INVALID_INPUT");

    const [updated] = await db
      .update(intakeForms)
      .set({ enabled: Boolean(body.enabled) })
      .where(and(eq(intakeForms.id, id), eq(intakeForms.orgId, orgId)))
      .returning({ id: intakeForms.id, enabled: intakeForms.enabled });

    if (!updated) throw new NotFoundError("Intake form not found");

    await recordAuditLog({
      orgId,
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "system.settings.updated",
      targetType: "intake_form",
      targetId: id,
      req,
      metadata: { enabled: updated.enabled },
    });

    return NextResponse.json({ form: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await ensureMigrated();
    const { auth, orgId } = await requireAdminAuth(req);
    const id = req.nextUrl.searchParams.get("id") || "";
    if (!id) throw new AppError("Intake form id is required", 400, "INVALID_INPUT");

    const deleted = await db
      .delete(intakeForms)
      .where(and(eq(intakeForms.id, id), eq(intakeForms.orgId, orgId)))
      .returning({ id: intakeForms.id });

    if (deleted.length === 0) throw new NotFoundError("Intake form not found");

    await recordAuditLog({
      orgId,
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "system.settings.updated",
      targetType: "intake_form",
      targetId: id,
      req,
      metadata: { deleted: true },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

