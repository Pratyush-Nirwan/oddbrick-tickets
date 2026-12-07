import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { auditLogs, orgMembers, orgs, sessions, users } from "@/db/schema";
import { hashPassword, SESSION_COOKIE_NAME } from "@/lib/auth";
import { recordAuditLog, redactAuditMetadata } from "@/lib/audit-log";
import { GET as getAuditLogsRoute } from "@/app/api/system/audit-logs/route";

describe("Audit Log Writer & Viewer", () => {
  let orgId: string;
  let adminUserId: string;
  let adminEmail: string;
  let adminSessionToken: string;
  let memberUserId: string;
  let memberSessionToken: string;

  beforeAll(async () => {
    await ensureMigrated();
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const pw = await hashPassword("AuditTestPass123!");

    adminEmail = `audit-admin-${suffix}@example.com`;
    const [admin] = await db
      .insert(users)
      .values({ email: adminEmail, name: "Audit Admin", passwordHash: pw })
      .returning();
    adminUserId = admin.id;

    const [member] = await db
      .insert(users)
      .values({
        email: `audit-member-${suffix}@example.com`,
        name: "Audit Member",
        passwordHash: pw,
      })
      .returning();
    memberUserId = member.id;

    const [org] = await db
      .insert(orgs)
      .values({ name: "Audit Org", slug: `audit-org-${suffix}`, createdById: adminUserId })
      .returning();
    orgId = org.id;

    await db.insert(orgMembers).values([
      { orgId, userId: adminUserId, role: "admin" },
      { orgId, userId: memberUserId, role: "member" },
    ]);

    adminSessionToken = `audit-admin-sess-${suffix}`;
    memberSessionToken = `audit-member-sess-${suffix}`;
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await db.insert(sessions).values([
      { id: adminSessionToken, userId: adminUserId, csrfToken: "csrf-admin", expiresAt },
      { id: memberSessionToken, userId: memberUserId, csrfToken: "csrf-member", expiresAt },
    ]);
  });

  function makeReq(url: string, token?: string): NextRequest {
    const headers = new Headers();
    if (token) {
      headers.set("cookie", `${SESSION_COOKIE_NAME}=${token}`);
    }
    headers.set("x-org-id", orgId);
    return new NextRequest(url, { method: "GET", headers });
  }

  it("redacts sensitive keys in metadata", () => {
    const redacted = redactAuditMetadata({
      password: "secret-password",
      clientSecret: "top-secret",
      nested: { sessionToken: "abc", safeField: "ok" },
    });
    expect(redacted.password).toBe("[redacted]");
    expect(redacted.clientSecret).toBe("[redacted]");
    expect((redacted.nested as Record<string, unknown>).sessionToken).toBe("[redacted]");
    expect((redacted.nested as Record<string, unknown>).safeField).toBe("ok");
  });

  it("enforces org admin RBAC on GET /api/system/audit-logs", async () => {
    const unauthRes = await getAuditLogsRoute(
      makeReq("http://localhost:3000/api/system/audit-logs")
    );
    expect(unauthRes.status).toBe(401);

    const memberRes = await getAuditLogsRoute(
      makeReq("http://localhost:3000/api/system/audit-logs", memberSessionToken)
    );
    expect(memberRes.status).toBe(403);

    const adminRes = await getAuditLogsRoute(
      makeReq("http://localhost:3000/api/system/audit-logs", adminSessionToken)
    );
    expect(adminRes.status).toBe(200);
  });

  it("records append-only events and supports filtering, pagination, and CSV export", async () => {
    const tag = `filter-tag-${Date.now()}`;
    await recordAuditLog({
      orgId,
      actorId: adminUserId,
      actorEmail: adminEmail,
      action: "system.settings.updated",
      targetType: "system_settings",
      targetId: tag,
      metadata: { secretToken: "should-not-leak", formulaTest: "=CMD|calc" },
    });

    await recordAuditLog({
      orgId,
      actorId: adminUserId,
      actorEmail: adminEmail,
      action: "auth.login.success",
      targetType: "session",
      targetId: adminUserId,
    });

    const filteredRes = await getAuditLogsRoute(
      makeReq(
        `http://localhost:3000/api/system/audit-logs?action=system.settings.updated&q=${encodeURIComponent(tag)}&page=1&pageSize=10`,
        adminSessionToken
      )
    );
    expect(filteredRes.status).toBe(200);
    const body = await filteredRes.json();
    expect(body.logs.length).toBe(1);
    expect(body.logs[0].targetId).toBe(tag);
    expect(body.logs[0].metadata.secretToken).toBe("[redacted]");
    expect(body.pagination.total).toBe(1);

    const csvRes = await getAuditLogsRoute(
      makeReq(
        `http://localhost:3000/api/system/audit-logs?action=system.settings.updated&q=${encodeURIComponent(tag)}&format=csv`,
        adminSessionToken
      )
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    expect(csvRes.headers.get("content-disposition")).toContain("oddbrick-tickets-audit-logs-");

    const csvText = await csvRes.text();
    expect(csvText).toContain("system.settings.updated");
    expect(csvText).toContain("[redacted]");
    expect(csvText).not.toContain("should-not-leak");

    // Verify export.audit_logs was recorded
    const exportRows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "export.audit_logs"));
    expect(exportRows.length).toBeGreaterThanOrEqual(1);
  });
});
