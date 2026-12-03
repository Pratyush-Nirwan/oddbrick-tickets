import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import {
  addTicketDependency,
  getTicketDependencies,
  removeTicketDependency,
} from "@/lib/dependencies-subtasks";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req, { skipCsrf: true });
    const { ticketId } = await params;
    const deps = await getTicketDependencies(auth.user.id, ticketId);
    return NextResponse.json(deps);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { ticketId } = await params;
    const body = await req.json();

    const deps = await addTicketDependency(auth.user.id, ticketId, {
      relatedTicketId:
        typeof body.relatedTicketId === "string" ? body.relatedTicketId : undefined,
      relatedTicketKey:
        typeof body.relatedTicketKey === "string" ? body.relatedTicketKey : undefined,
      direction: body.direction === "blocks" ? "blocks" : "blocked_by",
    });

    return NextResponse.json(deps, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> }
) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { ticketId } = await params;
    const dependencyId = req.nextUrl.searchParams.get("dependencyId") || "";

    const deps = await removeTicketDependency(auth.user.id, ticketId, dependencyId);
    return NextResponse.json(deps);
  } catch (err) {
    return handleApiError(err);
  }
}
