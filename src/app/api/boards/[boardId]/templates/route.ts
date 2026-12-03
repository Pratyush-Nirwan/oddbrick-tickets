import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import {
  createBoardTemplate,
  deleteBoardTemplate,
  listBoardTemplates,
} from "@/lib/templates-recurring";
import type { TicketPriority } from "@/db/schema";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ boardId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req, { skipCsrf: true });
    const { boardId } = await params;
    const templates = await listBoardTemplates(auth.user.id, boardId);
    return NextResponse.json({ templates });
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

    const template = await createBoardTemplate(auth.user.id, boardId, {
      name: String(body.name || ""),
      titleTemplate: typeof body.titleTemplate === "string" ? body.titleTemplate : "",
      descriptionTemplate:
        typeof body.descriptionTemplate === "string" ? body.descriptionTemplate : "",
      priority: (body.priority || "medium") as TicketPriority,
      labels: Array.isArray(body.labels) ? body.labels.map(String) : [],
      subtasks: Array.isArray(body.subtasks) ? body.subtasks : [],
    });

    return NextResponse.json({ template }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ boardId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { boardId } = await params;
    const templateId = req.nextUrl.searchParams.get("templateId") || "";
    const res = await deleteBoardTemplate(auth.user.id, boardId, templateId);
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
