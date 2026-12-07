import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { auditLogs, backupJobs, orgMembers, orgs, sessions, users } from "@/db/schema";
import { hashPassword, SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  createBackupJob,
  getBackupArchivePath,
  restoreBackupJob,
  verifyBackupJob,
} from "@/lib/backups";
import { GET as listBackupsRoute, PATCH as patchBackupsRoute } from "@/app/api/system/backups/route";
import { GET as downloadBackupRoute } from "@/app/api/system/backups/[id]/download/route";
import { POST as verifyBackupRoute } from "@/app/api/system/backups/[id]/verify/route";
import { POST as restoreBackupRoute } from "@/app/api/system/backups/[id]/restore/route";

describe("Scheduled Backup & Restore", () => {
  let tmpBackupDir: string;
  let origBackupDir: string | undefined;
  let orgId: string;
  let adminUserId: string;
  let adminEmail: string;
  let adminSession: string;
  let adminCsrf: string;
  let memberUserId: string;
  let memberSession: string;
  let memberCsrf: string;

  beforeAll(async () => {
    await ensureMigrated();
    origBackupDir = process.env.BACKUP_DIR;
    tmpBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), "ob-backup-test-"));
    process.env.BACKUP_DIR = tmpBackupDir;

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const pw = await hashPassword("BackupTest123!");

    adminEmail = `bk-admin-${suffix}@example.com`;
    const [admin] = await db
      .insert(users)
      .values({ email: adminEmail, name: "Backup Admin", passwordHash: pw })
      .returning();
    adminUserId = admin.id;

    const [member] = await db
      .insert(users)
      .values({ email: `bk-mem-${suffix}@example.com`, name: "Backup Member", passwordHash: pw })
      .returning();
    memberUserId = member.id;

    const [org] = await db
      .insert(orgs)
      .values({ name: "Backup Org", slug: `bk-org-${suffix}`, createdById: adminUserId })
      .returning();
    orgId = org.id;

    await db.insert(orgMembers).values([
      { orgId, userId: adminUserId, role: "admin" },
      { orgId, userId: memberUserId, role: "member" },
    ]);

    adminSession = `bk-sess-admin-${suffix}`;
    adminCsrf = `bk-csrf-admin-${suffix}`;
    memberSession = `bk-sess-mem-${suffix}`;
    memberCsrf = `bk-csrf-mem-${suffix}`;
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await db.insert(sessions).values([
      { id: adminSession, userId: adminUserId, csrfToken: adminCsrf, expiresAt },
      { id: memberSession, userId: memberUserId, csrfToken: memberCsrf, expiresAt },
    ]);
  });

  afterAll(() => {
    if (origBackupDir === undefined) delete process.env.BACKUP_DIR;
    else process.env.BACKUP_DIR = origBackupDir;
    fs.rmSync(tmpBackupDir, { recursive: true, force: true });
  });

  function makeReq(
    url: string,
    method: string,
    body?: unknown,
    auth?: { session: string; csrf: string }
  ): NextRequest {
    const headers = new Headers({
      "content-type": "application/json",
      "x-org-id": orgId,
    });
    if (auth) {
      headers.set("cookie", `${SESSION_COOKIE_NAME}=${auth.session}`);
      headers.set("x-csrf-token", auth.csrf);
    }
    return new NextRequest(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  it("enforces org admin RBAC on backup routes", async () => {
    const unauth = await listBackupsRoute(
      makeReq("http://localhost:3000/api/system/backups", "GET")
    );
    expect(unauth.status).toBe(401);

    const forbidden = await listBackupsRoute(
      makeReq("http://localhost:3000/api/system/backups", "GET", undefined, {
        session: memberSession,
        csrf: memberCsrf,
      })
    );
    expect(forbidden.status).toBe(403);

    const ok = await listBackupsRoute(
      makeReq("http://localhost:3000/api/system/backups", "GET", undefined, {
        session: adminSession,
        csrf: adminCsrf,
      })
    );
    expect(ok.status).toBe(200);
  });

  it("creates, verifies, downloads, and guards restore of backup archives, rejecting tampered files", async () => {
    const job = await createBackupJob({
      orgId,
      kind: "manual",
      createdBy: adminUserId,
      actorEmail: adminEmail,
      includeMinio: false,
      pgDumpRunner: async (outFile) => {
        fs.writeFileSync(outFile, Buffer.from("PGDMP-TEST-ARCHIVE-BYTES", "utf8"));
      },
    });

    expect(job.status).toBe("completed");
    expect(job.checksumSha256).toBeTruthy();
    expect(job.storagePath).toBeTruthy();

    // Verify via route
    const verifyRes = await verifyBackupRoute(
      makeReq(`http://localhost:3000/api/system/backups/${job.id}/verify`, "POST", {}, {
        session: adminSession,
        csrf: adminCsrf,
      }),
      { params: Promise.resolve({ id: job.id }) }
    );
    expect(verifyRes.status).toBe(200);
    const verifyData = await verifyRes.json();
    expect(verifyData.verified).toBe(true);
    expect(verifyData.job.status).toBe("verified");

    // Download via route
    const dlRes = await downloadBackupRoute(
      makeReq(`http://localhost:3000/api/system/backups/${job.id}/download`, "GET", undefined, {
        session: adminSession,
        csrf: adminCsrf,
      }),
      { params: Promise.resolve({ id: job.id }) }
    );
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get("content-type")).toBe("application/gzip");

    // Dry-run restore via route
    const dryRunRes = await restoreBackupRoute(
      makeReq(
        `http://localhost:3000/api/system/backups/${job.id}/restore`,
        "POST",
        { confirmLiveRestore: false },
        { session: adminSession, csrf: adminCsrf }
      ),
      { params: Promise.resolve({ id: job.id }) }
    );
    expect(dryRunRes.status).toBe(200);
    const dryBody = await dryRunRes.json();
    expect(dryBody.dryRun).toBe(true);
    expect(dryBody.verified).toBe(true);

    // Live restore without RESTORE phrase rejected
    const badPhraseRes = await restoreBackupRoute(
      makeReq(
        `http://localhost:3000/api/system/backups/${job.id}/restore`,
        "POST",
        { confirmLiveRestore: true, confirmPhrase: "WRONG" },
        { session: adminSession, csrf: adminCsrf }
      ),
      { params: Promise.resolve({ id: job.id }) }
    );
    expect(badPhraseRes.status).toBe(400);

    // Live restore with RESTORE phrase & injected runner succeeds
    let restoredBytes = "";
    const liveRes = await restoreBackupJob(
      job.id,
      {
        confirmLiveRestore: true,
        confirmPhrase: "RESTORE",
        pgRestoreRunner: async (dumpFile) => {
          restoredBytes = fs.readFileSync(dumpFile, "utf8");
        },
      },
      { id: adminUserId, email: adminEmail, orgId }
    );
    expect(liveRes.restored).toBe(true);
    expect(restoredBytes).toBe("PGDMP-TEST-ARCHIVE-BYTES");

    // Tamper archive on disk and verify rejection
    const archivePath = getBackupArchivePath(job);
    const raw = fs.readFileSync(archivePath);
    raw[raw.length - 1] = raw[raw.length - 1] ^ 0xff;
    fs.writeFileSync(archivePath, raw);

    await expect(verifyBackupJob(job.id)).rejects.toThrow(/checksum mismatch/i);

    const createdLogs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.targetId, job.id));
    const actions = createdLogs.map((l) => l.action);
    expect(actions).toContain("backup.created");
    expect(actions).toContain("backup.verified");
    expect(actions).toContain("backup.downloaded");
    expect(actions).toContain("backup.restored");

    await db.delete(backupJobs).where(eq(backupJobs.id, job.id));
  });

  it("persists backup schedule settings", async () => {
    const patchRes = await patchBackupsRoute(
      makeReq(
        "http://localhost:3000/api/system/backups",
        "PATCH",
        { enabled: true, intervalHours: 12, retentionCount: 14, includeMinio: false },
        { session: adminSession, csrf: adminCsrf }
      )
    );
    expect(patchRes.status).toBe(200);
    const body = await patchRes.json();
    expect(body.settings.enabled).toBe(true);
    expect(body.settings.intervalHours).toBe(12);
    expect(body.settings.retentionCount).toBe(14);
    expect(body.settings.includeMinio).toBe(false);
  });
});
