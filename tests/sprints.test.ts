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
import { createTicket, moveTicket } from "@/lib/tickets";
import {
  GET as listSprintsRoute,
  POST as createSprintRoute,
} from "@/app/api/boards/[boardId]/sprints/route";
import { GET as sprintMetricsRoute } from "@/app/api/boards/[boardId]/sprints/metrics/route";
import { PATCH as updateSprintRoute } from "@/app/api/sprints/[sprintId]/route";
import { POST as completeSprintRoute } from "@/app/api/sprints/[sprintId]/complete/route";
import { PATCH as patchTicketRoute } from "@/app/api/tickets/[ticketId]/route";

describe("Sprints & Cycles", () => {
  let memberUserId: string;
  let memberSession: string;
  let memberCsrf: string;
  let viewerSession: string;
  let viewerCsrf: string;
  let boardId: string;
  let todoColId: string;
  let doneColId: string;

  beforeAll(async () => {
    await ensureMigrated();
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const pw = await hashPassword("SprintTest123!");

    const [member] = await db
      .insert(users)
      .values({ email: `sp-m-${suffix}@example.com`, name: "Sprint Member", passwordHash: pw })
      .returning();
    memberUserId = member.id;

    const [viewer] = await db
      .insert(users)
      .values({ email: `sp-v-${suffix}@example.com`, name: "Sprint Viewer", passwordHash: pw })
      .returning();

    const [org] = await db
      .insert(orgs)
      .values({ name: "Sprint Org", slug: `sp-org-${suffix}`, createdById: memberUserId })
      .returning();

    await db.insert(orgMembers).values([
      { orgId: org.id, userId: memberUserId, role: "member" },
      { orgId: org.id, userId: viewer.id, role: "member" },
    ]);

    const [team] = await db
      .insert(teams)
      .values({ orgId: org.id, name: "Sprint Team", slug: `sp-team-${suffix}` })
      .returning();

    await db.insert(teamMembers).values([
      { teamId: team.id, userId: memberUserId, role: "lead" },
      { teamId: team.id, userId: viewer.id, role: "viewer" },
    ]);

    const [project] = await db
      .insert(projects)
      .values({ orgId: org.id, teamId: team.id, name: "Sprint Proj", key: `SP${suffix.slice(0, 3).toUpperCase()}` })
      .returning();

    const [board] = await db
      .insert(boards)
      .values({ orgId: org.id, teamId: team.id, projectId: project.id, name: "Sprint Board" })
      .returning();
    boardId = board.id;

    const [todo] = await db
      .insert(columns)
      .values({ boardId, name: "Todo", category: "todo", position: 0 })
      .returning();
    todoColId = todo.id;

    const [done] = await db
      .insert(columns)
      .values({ boardId, name: "Done", category: "done", position: 1 })
      .returning();
    doneColId = done.id;

    memberSession = `sp-sess-m-${suffix}`;
    memberCsrf = `sp-csrf-m-${suffix}`;
    viewerSession = `sp-sess-v-${suffix}`;
    viewerCsrf = `sp-csrf-v-${suffix}`;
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

  it("enforces RBAC, single active sprint, ticket rollover on complete, and burndown/velocity metrics", async () => {
    const viewerRes = await createSprintRoute(
      makeReq(
        `http://localhost:3000/api/boards/${boardId}/sprints`,
        "POST",
        { name: "Blocked Sprint" },
        { session: viewerSession, csrf: viewerCsrf }
      ),
      { params: Promise.resolve({ boardId }) }
    );
    expect(viewerRes.status).toBe(403);

    const s1Res = await createSprintRoute(
      makeReq(`http://localhost:3000/api/boards/${boardId}/sprints`, "POST", {
        name: "Sprint 1",
        status: "active",
        startDate: new Date(Date.now() - 2 * 86400_000).toISOString(),
        endDate: new Date(Date.now() + 5 * 86400_000).toISOString(),
      }),
      { params: Promise.resolve({ boardId }) }
    );
    expect(s1Res.status).toBe(201);
    const { sprint: sprint1 } = await s1Res.json();

    const s2Res = await createSprintRoute(
      makeReq(`http://localhost:3000/api/boards/${boardId}/sprints`, "POST", {
        name: "Sprint 2",
        status: "upcoming",
      }),
      { params: Promise.resolve({ boardId }) }
    );
    expect(s2Res.status).toBe(201);
    const { sprint: sprint2 } = await s2Res.json();

    // Cannot activate Sprint 2 while Sprint 1 is active
    const conflictRes = await updateSprintRoute(
      makeReq(`http://localhost:3000/api/sprints/${sprint2.id}`, "PATCH", {
        status: "active",
      }),
      { params: Promise.resolve({ sprintId: sprint2.id }) }
    );
    expect(conflictRes.status).toBe(409);

    // Create 2 tickets in Sprint 1, complete 1
    const tDone = await createTicket(memberUserId, boardId, {
      columnId: todoColId,
      title: "Done Ticket",
    });
    const tOpen = await createTicket(memberUserId, boardId, {
      columnId: todoColId,
      title: "Rollover Ticket",
    });

    await patchTicketRoute(
      makeReq(`http://localhost:3000/api/tickets/${tDone.id}`, "PATCH", {
        sprintId: sprint1.id,
      }),
      { params: Promise.resolve({ ticketId: tDone.id }) }
    );
    await patchTicketRoute(
      makeReq(`http://localhost:3000/api/tickets/${tOpen.id}`, "PATCH", {
        sprintId: sprint1.id,
      }),
      { params: Promise.resolve({ ticketId: tOpen.id }) }
    );

    await moveTicket(memberUserId, tDone.id, { targetColumnId: doneColId });

    // Burndown metrics before complete
    const metricsRes = await sprintMetricsRoute(
      makeReq(`http://localhost:3000/api/boards/${boardId}/sprints/metrics`, "GET"),
      { params: Promise.resolve({ boardId }) }
    );
    expect(metricsRes.status).toBe(200);
    const metrics = await metricsRes.json();
    expect(metrics.selectedSprint.id).toBe(sprint1.id);
    expect(metrics.burndown.length).toBeGreaterThan(0);

    // Complete Sprint 1 with rollover to Sprint 2
    const compRes = await completeSprintRoute(
      makeReq(`http://localhost:3000/api/sprints/${sprint1.id}/complete`, "POST", {
        rolloverTargetSprintId: sprint2.id,
      }),
      { params: Promise.resolve({ sprintId: sprint1.id }) }
    );
    expect(compRes.status).toBe(200);
    const compData = await compRes.json();
    expect(compData.rolledOverCount).toBe(1);

    const [reloadedOpen] = await db
      .select()
      .from(tickets)
      .where(eq(tickets.id, tOpen.id));
    expect(reloadedOpen.sprintId).toBe(sprint2.id);

    const listRes = await listSprintsRoute(
      makeReq(`http://localhost:3000/api/boards/${boardId}/sprints`, "GET"),
      { params: Promise.resolve({ boardId }) }
    );
    expect(listRes.status).toBe(200);

    const velRes = await sprintMetricsRoute(
      makeReq(`http://localhost:3000/api/boards/${boardId}/sprints/metrics`, "GET"),
      { params: Promise.resolve({ boardId }) }
    );
    const velData = await velRes.json();
    expect(velData.velocity.some((v: { sprintId: string; completedTickets: number }) => v.sprintId === sprint1.id && v.completedTickets === 1)).toBe(true);
  });
});
