import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import {
  users,
  orgs,
  orgMembers,
  teams,
  teamMembers,
  projects,
  boards,
  columns,
  tickets,
  ticketActivities,
} from "@/db/schema";
import { createSession, hashPassword } from "@/lib/auth";
import { GET } from "@/app/api/boards/[boardId]/analytics/route";
import { invalidateBoardAnalyticsCache } from "@/lib/analytics/board-analytics";

function makeReq(url: string, sessionId?: string, etag?: string) {
  const headers = new Headers();
  if (sessionId) headers.set("cookie", `patchwork_session=${sessionId}`);
  if (etag) headers.set("if-none-match", etag);
  return new NextRequest(url, { method: "GET", headers });
}

describe("Board Analytics API", () => {
  let adminCookie: string;
  let viewerCookie: string;
  let outsiderCookie: string;
  let boardId: string;
  let orgId: string;
  let teamId: string;
  let projectId: string;
  let projKey: string;
  let colTodoId: string;
  let memberId: string;

  beforeAll(async () => {
    const suffix = Date.now();
    const pw = await hashPassword("TestPassword123!");
    const [member] = await db
      .insert(users)
      .values({ email: `an-m-${suffix}@example.com`, name: "An Member", passwordHash: pw })
      .returning();
    const [viewer] = await db
      .insert(users)
      .values({ email: `an-v-${suffix}@example.com`, name: "An Viewer", passwordHash: pw })
      .returning();
    const [outsider] = await db
      .insert(users)
      .values({ email: `an-o-${suffix}@example.com`, name: "An Outsider", passwordHash: pw })
      .returning();

    adminCookie = (await createSession(member.id)).id;
    viewerCookie = (await createSession(viewer.id)).id;
    outsiderCookie = (await createSession(outsider.id)).id;

    const [org] = await db
      .insert(orgs)
      .values({ name: `An Org ${suffix}`, slug: `an-org-${suffix}` })
      .returning();
    orgId = org.id;
    memberId = member.id;
    await db.insert(orgMembers).values([
      { orgId: org.id, userId: member.id, role: "admin" },
      { orgId: org.id, userId: viewer.id, role: "member" },
    ]);

    const [team] = await db
      .insert(teams)
      .values({ orgId: org.id, name: "An Team", slug: `an-team-${suffix}` })
      .returning();
    teamId = team.id;
    await db.insert(teamMembers).values([
      { teamId: team.id, userId: member.id, role: "lead" },
      { teamId: team.id, userId: viewer.id, role: "viewer" },
    ]);

    const [proj] = await db
      .insert(projects)
      .values({ orgId: org.id, teamId: team.id, name: "An Proj", key: `AN${suffix % 100}` })
      .returning();
    projectId = proj.id;
    projKey = proj.key;
    const [board] = await db
      .insert(boards)
      .values({ orgId: org.id, teamId: team.id, projectId: proj.id, name: "An Board" })
      .returning();
    boardId = board.id;

    const [colTodo] = await db
      .insert(columns)
      .values({ boardId, name: "Backlog", position: 0, category: "todo", wipLimit: null })
      .returning();
    colTodoId = colTodo.id;
    const [colActive] = await db
      .insert(columns)
      .values({ boardId, name: "In Progress", position: 1, category: "active", wipLimit: 1 })
      .returning();
    const [colDone] = await db
      .insert(columns)
      .values({ boardId, name: "Done", position: 2, category: "done", wipLimit: null })
      .returning();

    const now = Date.now();
    const h = (hrs: number) => new Date(now - hrs * 3_600_000);

    // Ticket 1: created -50h (todo), moved to active -40h, moved to deleted col -30h, moved to done -20h, reopened to active -10h, moved to done -5h
    // Lead time = 45h, Cycle time = 35h, reopened = true
    const [t1] = await db
      .insert(tickets)
      .values({
        orgId: org.id,
        teamId: team.id,
        projectId: proj.id,
        boardId,
        columnId: colDone.id,
        number: 1,
        key: `${proj.key}-1`,
        title: "Normal + Reopened",
        priority: "high",
        reporterId: member.id,
        createdAt: h(50),
      })
      .returning();

    const deletedColId = "00000000-0000-4000-8000-000000000099";
    await db.insert(ticketActivities).values([
      {
        ticketId: t1.id,
        actorId: member.id,
        action: "ticket.created",
        details: { schemaVersion: 1, columnId: colTodo.id, columnName: "Backlog", source: "api" },
        createdAt: h(50),
      },
      {
        ticketId: t1.id,
        actorId: member.id,
        action: "ticket.moved",
        details: {
          schemaVersion: 1,
          fromColumnId: colTodo.id,
          toColumnId: colActive.id,
          fromColumnName: "Backlog",
          toColumnName: "In Progress",
          source: "drag",
        },
        createdAt: h(40),
      },
      {
        ticketId: t1.id,
        actorId: member.id,
        action: "ticket.moved",
        details: {
          schemaVersion: 1,
          fromColumnId: colActive.id,
          toColumnId: deletedColId,
          fromColumnName: "In Progress",
          toColumnName: "QA Old",
          source: "drag",
        },
        createdAt: h(30),
      },
      {
        ticketId: t1.id,
        actorId: member.id,
        action: "ticket.moved",
        details: {
          schemaVersion: 1,
          fromColumnId: deletedColId,
          toColumnId: colDone.id,
          fromColumnName: "QA Old",
          toColumnName: "Done",
          source: "drag",
        },
        createdAt: h(20),
      },
      {
        ticketId: t1.id,
        actorId: member.id,
        action: "ticket.moved",
        details: {
          schemaVersion: 1,
          fromColumnId: colDone.id,
          toColumnId: colActive.id,
          fromColumnName: "Done",
          toColumnName: "In Progress",
          source: "drag",
        },
        createdAt: h(10),
      },
      {
        ticketId: t1.id,
        actorId: member.id,
        action: "ticket.moved",
        details: {
          schemaVersion: 1,
          fromColumnId: colActive.id,
          toColumnId: colDone.id,
          fromColumnName: "In Progress",
          toColumnName: "Done",
          source: "drag",
        },
        createdAt: h(5),
      },
    ]);

    // Ticket 2: created -24h (todo), moved directly to done -4h (skipped active -> lead time only = 20h)
    const [t2] = await db
      .insert(tickets)
      .values({
        orgId: org.id,
        teamId: team.id,
        projectId: proj.id,
        boardId,
        columnId: colDone.id,
        number: 2,
        key: `${proj.key}-2`,
        title: "Skipped Active",
        priority: "medium",
        reporterId: member.id,
        createdAt: h(24),
      })
      .returning();
    await db.insert(ticketActivities).values([
      {
        ticketId: t2.id,
        actorId: member.id,
        action: "ticket.created",
        details: { schemaVersion: 1, columnId: colTodo.id, columnName: "Backlog", source: "api" },
        createdAt: h(24),
      },
      {
        ticketId: t2.id,
        actorId: member.id,
        action: "ticket.moved",
        details: {
          schemaVersion: 1,
          fromColumnId: colTodo.id,
          toColumnId: colDone.id,
          fromColumnName: "Backlog",
          toColumnName: "Done",
          source: "inline",
        },
        createdAt: h(4),
      },
    ]);

    // Tickets 3 & 4: currently in Active (2 > wipLimit 1 => overLimit)
    for (let n = 3; n <= 4; n++) {
      const [tw] = await db
        .insert(tickets)
        .values({
          orgId: org.id,
          teamId: team.id,
          projectId: proj.id,
          boardId,
          columnId: colActive.id,
          number: n,
          key: `${proj.key}-${n}`,
          title: `WIP ${n}`,
          priority: "low",
          reporterId: member.id,
          createdAt: h(2),
        })
        .returning();
      await db.insert(ticketActivities).values({
        ticketId: tw.id,
        actorId: member.id,
        action: "ticket.created",
        details: { schemaVersion: 1, columnId: colActive.id, columnName: "In Progress", source: "api" },
        createdAt: h(2),
      });
    }

    // Ensure no stale cache
    invalidateBoardAnalyticsCache(boardId);
    // Avoid unused import lint
    expect(eq).toBeDefined();
  });

  it("enforces RBAC on GET /api/boards/[boardId]/analytics", async () => {
    const unauth = await GET(
      makeReq(`http://localhost:3000/api/boards/${boardId}/analytics`),
      { params: Promise.resolve({ boardId }) }
    );
    expect(unauth.status).toBe(401);

    const outsider = await GET(
      makeReq(`http://localhost:3000/api/boards/${boardId}/analytics`, outsiderCookie),
      { params: Promise.resolve({ boardId }) }
    );
    expect(outsider.status).toBe(403);

    const viewer = await GET(
      makeReq(`http://localhost:3000/api/boards/${boardId}/analytics`, viewerCookie),
      { params: Promise.resolve({ boardId }) }
    );
    expect(viewer.status).toBe(200);
  });

  it("computes lead time, cycle time, reopens, incomplete history, deleted columns, WIP, and ETag 304", async () => {
    // Insert incomplete-history ticket after ensureMigrated() has already run
    await db.insert(tickets).values({
      orgId,
      teamId,
      projectId,
      boardId,
      columnId: colTodoId,
      number: 5,
      key: `${projKey}-5`,
      title: "Incomplete History",
      priority: "none",
      reporterId: memberId,
      createdAt: new Date(Date.now() - 10 * 3_600_000),
    });
    invalidateBoardAnalyticsCache(boardId);

    const res = await GET(
      makeReq(`http://localhost:3000/api/boards/${boardId}/analytics?range=30d`, adminCookie),
      { params: Promise.resolve({ boardId }) }
    );
    expect(res.status).toBe(200);
    const etag = res.headers.get("etag");
    expect(etag).toBeTruthy();

    const data = await res.json();
    expect(data.scope).toBe("all");
    expect(data.availableScopes).toEqual(["all", "team", "mine"]);
    expect(data.kpis.completedCount).toBe(2);
    expect(data.kpis.reopenCount).toBe(1);
    expect(data.kpis.incompleteHistoryCount).toBe(1);
    // Lead time: t1=45h, t2=20h -> avg=32.5h, median=32.5h
    expect(data.kpis.leadTime.count).toBe(2);
    expect(data.kpis.leadTime.avgHours).toBe(32.5);
    expect(data.kpis.leadTime.medianHours).toBe(32.5);
    // Cycle time: t1=35h only (t2 skipped active)
    expect(data.kpis.cycleTime.count).toBe(1);
    expect(data.kpis.cycleTime.medianHours).toBe(35);

    // WIP: In Progress has 2 tickets with limit 1 -> overLimit true
    const activeWip = data.wip.find((w: { name: string }) => w.name === "In Progress");
    expect(activeWip.count).toBe(2);
    expect(activeWip.overLimit).toBe(true);
    expect(data.kpis.overLimitColumns).toBe(1);

    // Deleted column appears in timeInColumn, excluded from WIP
    const deletedDwell = data.timeInColumn.find((c: { isDeleted: boolean }) => c.isDeleted);
    expect(deletedDwell).toBeTruthy();
    expect(deletedDwell.name).toBe("Deleted column: QA Old");
    expect(deletedDwell.avgHours).toBe(10);
    expect(data.wip.some((w: { name: string }) => w.name.includes("QA Old"))).toBe(false);

    // Throughput has weekly buckets summing to 2
    const throughputSum = data.throughput.reduce(
      (s: number, w: { count: number }) => s + w.count,
      0
    );
    expect(throughputSum).toBe(2);

    // ETag 304
    const res304 = await GET(
      makeReq(
        `http://localhost:3000/api/boards/${boardId}/analytics?range=30d`,
        adminCookie,
        etag!
      ),
      { params: Promise.resolve({ boardId }) }
    );
    expect(res304.status).toBe(304);

    // Role scoping: viewer is forced to 'mine' even if ?scope=all is passed
    const viewerRes = await GET(
      makeReq(
        `http://localhost:3000/api/boards/${boardId}/analytics?range=30d&scope=all`,
        viewerCookie
      ),
      { params: Promise.resolve({ boardId }) }
    );
    expect(viewerRes.status).toBe(200);
    const viewerData = await viewerRes.json();
    expect(viewerData.scope).toBe("mine");
    expect(viewerData.availableScopes).toEqual(["mine"]);
    expect(viewerData.kpis.completedCount).toBe(0);
    expect(viewerData.kpis.totalWip).toBe(0);
    expect(viewerData.memberPerformance).toEqual([]);
    expect(data.memberPerformance.length).toBeGreaterThan(0);
  });
});
