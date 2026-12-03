import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError } from "@/lib/http";
import { requireAdminAuth } from "@/lib/system";
import { verifyBackupJob } from "@/lib/backups";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await ensureMigrated();
    const { auth, orgId } = await requireAdminAuth(req);
    const { id } = await params;

    const { job, manifest } = await verifyBackupJob(id, {
      id: auth.user.id,
      email: auth.user.email,
      orgId,
    });

    return NextResponse.json({
      verified: true,
      job,
      manifest,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
