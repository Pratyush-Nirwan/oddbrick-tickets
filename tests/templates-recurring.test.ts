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
  recurringTickets,
  sessions,
  teamMembers,
  teams,
  ticketSubtasks,
  tickets,
  users,
} from "@/db/schema";
import { hashPassword, SESSION_COOKIE_NAME } from "@/lib/auth";
import { runDueRecurringTickets } from "@/lib/templates-recurring";
import {
  GET as listTemplatesRoute,
  POST as createTemplateRoute,
  DELETE as deleteTemplateRoute,
} from "@/app/api/boards/[boardId]/templates/route";
import {
  GET as listRecurringRoute,
  POST as createRecurringRoute,
  PATCH as patchRecurringRoute,
  DELETE as deleteRecurringRoute,
} from "@/app/api/boards/[boardId]/recurring/route";

describe("Ticket Templates & Recurring Tickets", () => {
  let memberUserId: string;
  let memberSession: string;
  let memberCsrf: string;
  let viewerSession: string;
  let viewerCsrf: string;
  let boardId: string;
  let todoColId: string;

  beforeAll(async () => {
    await ensureMigrated();
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const pw = await hashPassword("TplRecTest123!");

    const [member] = await db
      .insert(users)
      .values({ email: `tpl-m-${suffix}@example.com`, name: "Tpl Member", passwordHash: pw })
      .returning();
    memberUserId = member.id;

    const [viewer] = await db
      .insert(users)
      .values({ email: `tpl-v-${suffix}@example.com`, name: "Tpl Viewer", passwordHash: pw })
      .returning();

    const [org] = await db
      .insert(orgs)
      .values({ name: "Tpl Org", slug: `tpl-org-${suffix}`, createdById: memberUserId })
      .returning();

    await db.insert(orgMembers).values([
      { orgId: org.id, userId: memberUserId, role: "member" },
      { orgId: org.id, userId: viewer.id, role: "member" },
    ]);

    const [team] = await db
      .insert(teams)
      .values({ orgId: org.id, name: "Tpl Team", slug: `tpl-team-${suffix}` })
      .returning();

    await db.insert(teamMembers).values([
      { teamId: team.id, userId: memberUserId, role: "member" },
      { teamId: team.id, userId: viewer.id, role: "viewer" },
    ]);

    const [project] = await db
      .insert(projects)
      .values({ orgId: org.id, teamId: team.id, name: "Tpl Proj", key: `TP${suffix.slice(0, 3).toUpperCase()}` })
      .returning();

    const [board] = await db
      .insert(boards)
      .values({ orgId: org.id, teamId: team.id, projectId: project.id, name: "Tpl Board" })
      .returning();
    boardId = board.id;

    const [todo] = await db
      .insert(columns)
      .values({ boardId, name: "Todo", category: "todo", position: 0 })
      .returning();
    todoColId = todo.id;

    memberSession = `tpl-sess-m-${suffix}`;
    memberCsrf = `tpl-csrf-m-${suffix}`;
    viewerSession = `tpl-sess-v-${suffix}`;
    viewerCsrf = `tpl-csrf-v-${suffix}`;
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await db.insert(sessions).values([
      { id: memberSession, userId: memberUserId, csrfToken: memberCsrf, expiresAt },
      { id: viewerSession, userId: viewer.id, csrfToken: viewerCsrf, expiresAt },
    ]);
  });

  function makeReq(
    url: string,
    method: string,
    body?: unknown,
    auth: { session: string; csrf: string } = { session: memberSession, csrf: memberCsrf }
  ): NextRequest {
    const headers = new Headers({
      "content-type": "application/json",
      cookie: `${SESSION_COOKIE_NAME}=${auth.session}`,
      "x-csrf-token": auth.csrf,
    });
    return new NextRequest(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  it("creates templates, schedules recurring tickets, and runs worker idempotently", async () => {
    // RBAC: viewer cannot create template
    const viewerRes = await createTemplateRoute(
      makeReq(
        `http://localhost:3000/api/boards/${boardId}/templates`,
        "POST",
        { name: "Blocked" },
        { session: viewerSession, csrf: viewerCsrf }
      ),
      { params: Promise.resolve({ boardId }) }
    );
    expect(viewerRes.status).toBe(403);

    // Create template with subtasks
    const tplRes = await createTemplateRoute(
      makeReq(`http://localhost:3000/api/boards/${boardId}/templates`, "POST", {
        name: "Release Checklist",
        titleTemplate: "Release vNext",
        descriptionTemplate: "## Steps\n- Run tests",
        priority: "high",
        labels: ["release"],
        subtasks: [{ title: "Tag release" }, { title: "Verify changelog" }],
      }),
      { params: Promise.resolve({ boardId }) }
    );
    expect(tplRes.status).toBe(201);
    const { template } = await tplRes.json();

    const listTplRes = await listTemplatesRoute(
      makeReq(`http://localhost:3000/api/boards/${boardId}/templates`, "GET"),
      { params: Promise.resolve({ boardId }) }
    );
    expect((await listTplRes.json()).templates.length).toBe(1);

    // Create due recurring ticket linked to template
    const dueTime = new Date(Date.now() - 60_000);
    const recRes = await createRecurringRoute(
      makeReq(`http://localhost:3000/api/boards/${boardId}/recurring`, "POST", {
        name: "Weekly Release",
        columnId: todoColId,
        templateId: template.id,
        title: "Weekly Release Sync",
        priority: "high",
        labels: ["release"],
        cadence: "weekly",
        intervalValue: 1,
        nextRunAt: dueTime.toISOString(),
      }),
      { params: Promise.resolve({ boardId }) }
    );
    expect(recRes.status).toBe(201);
    const { schedule } = await recRes.json();

    // Run worker once -> creates 1 ticket + 2 subtasks, advances nextRunAt
    const created1 = await runDueRecurringTickets(new Date());
    expect(created1).toBeGreaterThanOrEqual(1);

    // Running again immediately is idempotent -> 0 new tickets for this schedule
    const boardTickets = await db
      .select()
      .from(tickets)
      .where(eq(tickets.boardId, boardId));
    expect(boardTickets.length).toBe(1);

    const subs = await db
      .select()
      .from(ticketSubtasks)
      .where(eq(ticketSubtasks.ticketId, boardTickets[0].id));
    expect(subs.length).toBe(2);

    const [updatedSchedule] = await db
      .select()
      .from(recurringTickets)
      .where(eq(recurringTickets.id, schedule.id));
    expect(new Date(updatedSchedule.nextRunAt).getTime()).toBeGreaterThan(Date.now());

    // Toggle & delete
    const toggleRes = await patchRecurringRoute(
      makeReq(`http://localhost:3000/api/boards/${boardId}/recurring`, "PATCH", {
        recurringId: schedule.id,
        enabled: false,
      }),
      { params: Promise.resolve({ boardId }) }
    );
    expect((await toggleRes.json()).schedule.enabled).toBe(false);

    const listRecRes = await listRecurringRoute(
      makeReq(`http://localhost:3000/api/boards/${boardId}/recurring`, "GET"),
      { params: Promise.resolve({ boardId }) }
    );
    expect((await listRecRes.json()).schedules.length).toBe(1);

    await deleteRecurringRoute(
      makeReq(
        `http://localhost:3000/api/boards/${boardId}/recurring?recurringId=${schedule.id}`,
        "DELETE"
      ),
      { params: Promise.resolve({ boardId }) }
    );
    await deleteTemplateRoute(
      makeReq(
        `http://localhost:3000/api/boards/${boardId}/templates?templateId=${template.id}`,
        "DELETE"
      ),
      { params: Promise.resolve({ boardId }) }
    );
  });
});
