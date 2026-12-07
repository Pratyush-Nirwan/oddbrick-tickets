import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { backupJobs } from "@/db/schema";
import { handleApiError } from "@/lib/http";
import { requireAdminAuth } from "@/lib/system";
import { getBackupArchivePath } from "@/lib/backups";
import { NotFoundError } from "@/lib/errors";
import { sanitizeFilename } from "@/lib/platform";
import { recordAuditLog } from "@/lib/audit-log";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await ensureMigrated();
    const { auth, orgId } = await requireAdminAuth(req);
    const { id } = await params;

    const [job] = await db.select().from(backupJobs).where(eq(backupJobs.id, id)).limit(1);
    if (!job) {
      throw new NotFoundError("Backup job not found");
    }

    const archivePath = getBackupArchivePath(job);
    if (!fs.existsSync(archivePath)) {
      throw new NotFoundError("Backup archive file not found");
    }

    const bytes = fs.readFileSync(archivePath);
    const filename = sanitizeFilename(path.basename(archivePath), "oddbrick-tickets-backup.tar.gz");

    await recordAuditLog({
      orgId,
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "backup.downloaded",
      targetType: "backup_job",
      targetId: job.id,
      req,
      metadata: { filename },
    });

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": "application/gzip",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
