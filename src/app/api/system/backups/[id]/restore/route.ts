import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError } from "@/lib/http";
import { requireAdminAuth } from "@/lib/system";
import { restoreBackupJob } from "@/lib/backups";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await ensureMigrated();
    const { auth, orgId } = await requireAdminAuth(req);
    const { id } = await params;
    const body = await req.json().catch(() => ({}));

    const result = await restoreBackupJob(
      id,
      {
        confirmLiveRestore: Boolean(body.confirmLiveRestore),
        confirmPhrase: typeof body.confirmPhrase === "string" ? body.confirmPhrase : undefined,
      },
      {
        id: auth.user.id,
        email: auth.user.email,
        orgId,
      }
    );

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
