import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import {
  boards,
  columns,
  orgMembers,
  orgs,
  projects,
  sessions,
  teamMembers,
  teams,
  tickets,
  users,
} from "@/db/schema";
import { hashPassword, SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  GET as listIntakeFormsRoute,
  POST as createIntakeFormRoute,
  PATCH as patchIntakeFormRoute,
} from "@/app/api/system/intake-forms/route";
import {
  GET as getPublicFormRoute,
  POST as submitPublicFormRoute,
} from "@/app/api/intake/[slug]/route";
import { POST as emailIntakeRoute } from "@/app/api/intake/email/route";

describe("Email-to-Ticket & Public Intake Form", () => {
  let orgId: string;
  let adminUserId: string;
  let adminSession: string;
  let adminCsrf: string;
  let memberSession: string;
  let memberCsrf: string;
  let boardId: string;
  let todoColId: string;

  beforeAll(async () => {
    await ensureMigrated();
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const pw = await hashPassword("IntakeTest123!");

    const [admin] = await db
      .insert(users)
      .values({ email: `in-adm-${suffix}@example.com`, name: "Intake Admin", passwordHash: pw })
      .returning();
    adminUserId = admin.id;

    const [member] = await db
      .insert(users)
      .values({ email: `in-mem-${suffix}@example.com`, name: "Intake Member", passwordHash: pw })
      .returning();

    const [org] = await db
      .insert(orgs)
      .values({ name: "Intake Org", slug: `in-org-${suffix}`, createdById: adminUserId })
      .returning();
    orgId = org.id;

    await db.insert(orgMembers).values([
      { orgId, userId: adminUserId, role: "admin" },
      { orgId, userId: member.id, role: "member" },
    ]);

    const [team] = await db
      .insert(teams)
      .values({ orgId, name: "Intake Team", slug: `in-team-${suffix}` })
      .returning();

    await db.insert(teamMembers).values([
      { teamId: team.id, userId: adminUserId, role: "lead" },
      { teamId: team.id, userId: member.id, role: "member" },
    ]);

    const [project] = await db
      .insert(projects)
      .values({ orgId, teamId: team.id, name: "Intake Proj", key: `IN${suffix.slice(0, 3).toUpperCase()}` })
      .returning();

    const [board] = await db
      .insert(boards)
      .values({ orgId, teamId: team.id, projectId: project.id, name: "Intake Board" })
      .returning();
    boardId = board.id;

    const [todo] = await db
      .insert(columns)
      .values({ boardId, name: "Triage", category: "todo", position: 0 })
      .returning();
    todoColId = todo.id;

    adminSession = `in-sess-a-${suffix}`;
    adminCsrf = `in-csrf-a-${suffix}`;
    memberSession = `in-sess-m-${suffix}`;
    memberCsrf = `in-csrf-m-${suffix}`;
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await db.insert(sessions).values([
      { id: adminSession, userId: adminUserId, csrfToken: adminCsrf, expiresAt },
      { id: memberSession, userId: member.id, csrfToken: memberCsrf, expiresAt },
    ]);
  });

  function makeAdminReq(
    url: string,
    method: string,
    body?: unknown,
    auth: { session: string; csrf: string } = { session: adminSession, csrf: adminCsrf }
  ): NextRequest {
    const headers = new Headers({
      "content-type": "application/json",
      "x-org-id": orgId,
      cookie: `${SESSION_COOKIE_NAME}=${auth.session}`,
      "x-csrf-token": auth.csrf,
    });
    return new NextRequest(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  it("enforces admin RBAC, validates intake token, creates tickets via public form & email bridge, and rejects disabled forms", async () => {
    const forbidden = await listIntakeFormsRoute(
      makeAdminReq("http://localhost:3000/api/system/intake-forms", "GET", undefined, {
        session: memberSession,
        csrf: memberCsrf,
      })
    );
    expect(forbidden.status).toBe(403);

    const slug = `bug-report-${Date.now()}`;
    const createRes = await createIntakeFormRoute(
      makeAdminReq("http://localhost:3000/api/system/intake-forms", "POST", {
        boardId,
        columnId: todoColId,
        slug,
        title: "External Bug Report",
        description: "Report production bugs",
        defaultPriority: "high",
        labels: ["external"],
      })
    );
    expect(createRes.status).toBe(201);
    const { form, intakeToken } = await createRes.json();
    expect(intakeToken).toMatch(/^pw_in_/);

    // Public metadata excludes internal IDs & token
    const metaRes = await getPublicFormRoute(
      new NextRequest(`http://localhost:3000/api/intake/${slug}`),
      { params: Promise.resolve({ slug }) }
    );
    expect(metaRes.status).toBe(200);
    const metaBody = await metaRes.json();
    expect(metaBody.form.title).toBe("External Bug Report");
    expect(metaBody.form.boardId).toBeUndefined();

    // Invalid token rejected
    const badTokenRes = await submitPublicFormRoute(
      new NextRequest(`http://localhost:3000/api/intake/${slug}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "wrong-token", title: "Bad" }),
      }),
      { params: Promise.resolve({ slug }) }
    );
    expect(badTokenRes.status).toBe(401);

    // Valid public submission
    const okFormRes = await submitPublicFormRoute(
      new NextRequest(`http://localhost:3000/api/intake/${slug}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token: intakeToken,
          name: "Grace Hopper",
          email: "grace@example.com",
          title: "Login button misaligned",
          description: "Seen on Safari",
        }),
      }),
      { params: Promise.resolve({ slug }) }
    );
    expect(okFormRes.status).toBe(201);
    const okFormData = await okFormRes.json();
    expect(okFormData.ticketKey).toBeTruthy();

    // Valid email-bridge submission
    const emailRes = await emailIntakeRoute(
      new NextRequest("http://localhost:3000/api/intake/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-intake-token": intakeToken,
        },
        body: JSON.stringify({
          slug,
          from: "ops@example.com",
          subject: "Alert: Disk 90%",
          text: "Check worker node",
        }),
      })
    );
    expect(emailRes.status).toBe(201);

    const createdTickets = await db
      .select()
      .from(tickets)
      .where(eq(tickets.boardId, boardId));
    expect(createdTickets.length).toBe(2);

    // Disable form -> subsequent submission returns 404
    await patchIntakeFormRoute(
      makeAdminReq("http://localhost:3000/api/system/intake-forms", "PATCH", {
        id: form.id,
        enabled: false,
      })
    );

    const disabledRes = await submitPublicFormRoute(
      new NextRequest(`http://localhost:3000/api/intake/${slug}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: intakeToken, title: "After disable" }),
      }),
      { params: Promise.resolve({ slug }) }
    );
    expect(disabledRes.status).toBe(404);
  });
});
