import { NextRequest, NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { backupJobs } from "@/db/schema";
import { handleApiError } from "@/lib/http";
import { requireAdminAuth } from "@/lib/system";
import { createBackupJob } from "@/lib/backups";
import { getSystemSetting, setSystemSetting } from "@/lib/settings";
import { recordAuditLog } from "@/lib/audit-log";

export async function GET(req: NextRequest) {
  try {
    await ensureMigrated();
    await requireAdminAuth(req);

    const [jobs, settings] = await Promise.all([
      db.select().from(backupJobs).orderBy(desc(backupJobs.createdAt)).limit(50),
      getSystemSetting("backups"),
    ]);

    return NextResponse.json({ jobs, settings });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureMigrated();
    const { auth, orgId } = await requireAdminAuth(req);
    const body = await req.json().catch(() => ({}));

    const job = await createBackupJob({
      orgId,
      kind: "manual",
      createdBy: auth.user.id,
      actorEmail: auth.user.email,
      includeMinio:
        typeof body.includeMinio === "boolean" ? body.includeMinio : undefined,
    });

    return NextResponse.json({ job }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    await ensureMigrated();
    const { auth, orgId } = await requireAdminAuth(req);
    const body = await req.json();

    const current = await getSystemSetting("backups");
    const updated = await setSystemSetting(
      "backups",
      {
        ...current,
        ...body,
      },
      auth.user.id
    );

    await recordAuditLog({
      orgId,
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "system.settings.updated",
      targetType: "system_settings",
      targetId: "backups",
      req,
      metadata: { section: "backups", enabled: updated.enabled, intervalHours: updated.intervalHours },
    });

    return NextResponse.json({ settings: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
