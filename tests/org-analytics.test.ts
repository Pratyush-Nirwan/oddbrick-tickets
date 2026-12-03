import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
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
import { GET } from "@/app/api/orgs/[orgId]/analytics/route";
import { invalidateOrgAnalyticsCache } from "@/lib/analytics/org-analytics";

function makeReq(url: string, sessionId?: string, etag?: string) {
  const headers = new Headers();
  if (sessionId) headers.set("cookie", `patchwork_session=${sessionId}`);
  if (etag) headers.set("if-none-match", etag);
  return new NextRequest(url, { method: "GET", headers });
}

describe("Organization-wide Admin Analytics API", () => {
  let adminCookie: string;
  let leadCookie: string;
  let memberCookie: string;
  let viewerCookie: string;
  let otherAdminCookie: string;
  let orgId: string;
  let teamAId: string;
  let teamBId: string;
  let projAId: string;
  let boardAId: string;
  let colATodoId: string;
  let adminId: string;

  beforeAll(async () => {
    const suffix = Date.now();
    const pw = await hashPassword("TestPassword123!");

    const [admin] = await db
      .insert(users)
      .values({ email: `oa-adm-${suffix}@example.com`, name: "Org Admin", passwordHash: pw })
      .returning();
    const [lead] = await db
      .insert(users)
      .values({ email: `oa-lead-${suffix}@example.com`, name: "Team Lead", passwordHash: pw })
      .returning();
    const [member] = await db
      .insert(users)
      .values({ email: `oa-mem-${suffix}@example.com`, name: "Team Member", passwordHash: pw })
      .returning();
    const [viewer] = await db
      .insert(users)
      .values({ email: `oa-view-${suffix}@example.com`, name: "Team Viewer", passwordHash: pw })
      .returning();
    const [otherAdmin] = await db
      .insert(users)
      .values({ email: `oa-other-${suffix}@example.com`, name: "Other Admin", passwordHash: pw })
      .returning();

    adminId = admin.id;
    adminCookie = (await createSession(admin.id)).id;
    leadCookie = (await createSession(lead.id)).id;
    memberCookie = (await createSession(member.id)).id;
    viewerCookie = (await createSession(viewer.id)).id;
    otherAdminCookie = (await createSession(otherAdmin.id)).id;

    const [org] = await db
      .insert(orgs)
      .values({ name: `OA Org ${suffix}`, slug: `oa-org-${suffix}` })
      .returning();
    orgId = org.id;

    const [otherOrg] = await db
      .insert(orgs)
      .values({ name: `OA Other ${suffix}`, slug: `oa-other-${suffix}` })
      .returning();

    await db.insert(orgMembers).values([
      { orgId, userId: admin.id, role: "admin" },
      { orgId, userId: lead.id, role: "member" },
      { orgId, userId: member.id, role: "member" },
      { orgId, userId: viewer.id, role: "member" },
      { orgId: otherOrg.id, userId: otherAdmin.id, role: "admin" },
    ]);

    const [teamA] = await db
      .insert(teams)
      .values({ orgId, name: "Alpha Team", slug: `oa-alpha-${suffix}` })
      .returning();
    const [teamB] = await db
      .insert(teams)
      .values({ orgId, name: "Beta Team", slug: `oa-beta-${suffix}` })
      .returning();
    teamAId = teamA.id;
    teamBId = teamB.id;

    await db.insert(teamMembers).values([
      { teamId: teamA.id, userId: lead.id, role: "lead" },
      { teamId: teamA.id, userId: member.id, role: "member" },
      { teamId: teamA.id, userId: viewer.id, role: "viewer" },
    ]);

    const [projA] = await db
      .insert(projects)
      .values({ orgId, teamId: teamA.id, name: "Alpha Proj", key: `OAA${suffix % 100}` })
      .returning();
    const [projB] = await db
      .insert(projects)
      .values({ orgId, teamId: teamB.id, name: "Beta Proj", key: `OAB${suffix % 100}` })
      .returning();
    projAId = projA.id;

    const [boardA] = await db
      .insert(boards)
      .values({ orgId, teamId: teamA.id, projectId: projA.id, name: "Alpha Board" })
      .returning();
    const [boardB] = await db
      .insert(boards)
      .values({ orgId, teamId: teamB.id, projectId: projB.id, name: "Beta Board" })
      .returning();
    boardAId = boardA.id;

    const [colATodo] = await db
      .insert(columns)
      .values({ boardId: boardA.id, name: "Todo", position: 0, category: "todo" })
      .returning();
    colATodoId = colATodo.id;
    const [colAActive] = await db
      .insert(columns)
      .values({ boardId: boardA.id, name: "In Progress", position: 1, category: "active", wipLimit: 1 })
      .returning();
    const [colADone] = await db
      .insert(columns)
      .values({ boardId: boardA.id, name: "Done", position: 2, category: "done" })
      .returning();

    const [colBTodo] = await db
      .insert(columns)
      .values({ boardId: boardB.id, name: "Todo", position: 0, category: "todo" })
      .returning();
    const [colBDone] = await db
      .insert(columns)
      .values({ boardId: boardB.id, name: "Done", position: 1, category: "done" })
      .returning();

    const now = Date.now();
    const h = (hrs: number) => new Date(now - hrs * 3_600_000);

    // Current-window completed ticket in Team A (lead=20h, cycle=10h)
    const [t1] = await db
      .insert(tickets)
      .values({
        orgId,
        teamId: teamA.id,
        projectId: projA.id,
        boardId: boardA.id,
        columnId: colADone.id,
        number: 1,
        key: `${projA.key}-1`,
        title: "Alpha Done Current",
        priority: "high",
        assigneeId: admin.id,
        reporterId: admin.id,
        createdAt: h(30),
      })
      .returning();
    await db.insert(ticketActivities).values([
      {
        ticketId: t1.id,
        actorId: admin.id,
        action: "ticket.created",
        details: { schemaVersion: 1, columnId: colATodo.id, columnName: "Todo", source: "api" },
        createdAt: h(30),
      },
      {
        ticketId: t1.id,
        actorId: admin.id,
        action: "ticket.moved",
        details: {
          schemaVersion: 1,
          fromColumnId: colATodo.id,
          toColumnId: colAActive.id,
          fromColumnName: "Todo",
          toColumnName: "In Progress",
          source: "drag",
        },
        createdAt: h(20),
      },
      {
        ticketId: t1.id,
        actorId: admin.id,
        action: "ticket.moved",
        details: {
          schemaVersion: 1,
          fromColumnId: colAActive.id,
          toColumnId: colADone.id,
          fromColumnName: "In Progress",
          toColumnName: "Done",
          source: "command",
        },
        createdAt: h(10),
      },
    ]);

    // Prior-window completed ticket in Team B (for 30d delta: completed 40d ago, lead=20h)
    const [t2] = await db
      .insert(tickets)
      .values({
        orgId,
        teamId: teamB.id,
        projectId: projB.id,
        boardId: boardB.id,
        columnId: colBDone.id,
        number: 1,
        key: `${projB.key}-1`,
        title: "Beta Done Prior",
        priority: "medium",
        assigneeId: lead.id,
        reporterId: admin.id,
        createdAt: h(42 * 24),
      })
      .returning();
    await db.insert(ticketActivities).values([
      {
        ticketId: t2.id,
        actorId: admin.id,
        action: "ticket.created",
        details: { schemaVersion: 1, columnId: colBTodo.id, columnName: "Todo", source: "api" },
        createdAt: h(42 * 24),
      },
      {
        ticketId: t2.id,
        actorId: admin.id,
        action: "ticket.moved",
        details: {
          schemaVersion: 1,
          fromColumnId: colBTodo.id,
          toColumnId: colBDone.id,
          fromColumnName: "Todo",
          toColumnName: "Done",
          source: "inline",
        },
        createdAt: h(41 * 24),
      },
    ]);

    // Open overdue + over-WIP tickets in Team A
    for (let n = 2; n <= 3; n++) {
      const [tw] = await db
        .insert(tickets)
        .values({
          orgId,
          teamId: teamA.id,
          projectId: projA.id,
          boardId: boardA.id,
          columnId: colAActive.id,
          number: n,
          key: `${projA.key}-${n}`,
          title: `Alpha Active ${n}`,
          priority: "urgent",
          assigneeId: n === 2 ? member.id : null,
          reporterId: admin.id,
          dueDate: h(48),
          createdAt: h(20 * 24),
          updatedAt: h(20 * 24),
        })
        .returning();
      await db.insert(ticketActivities).values({
        ticketId: tw.id,
        actorId: admin.id,
        action: "ticket.created",
        details: { schemaVersion: 1, columnId: colAActive.id, columnName: "In Progress", source: "api" },
        createdAt: h(20 * 24),
      });
    }

    invalidateOrgAnalyticsCache(orgId);
  });

  it("enforces org admin RBAC strictly (401/403/200)", async () => {
    const unauth = await GET(makeReq(`http://localhost:3000/api/orgs/${orgId}/analytics`), {
      params: Promise.resolve({ orgId }),
    });
    expect(unauth.status).toBe(401);

    for (const cookie of [viewerCookie, memberCookie, leadCookie, otherAdminCookie]) {
      const forbidden = await GET(
        makeReq(`http://localhost:3000/api/orgs/${orgId}/analytics`, cookie),
        { params: Promise.resolve({ orgId }) }
      );
      expect(forbidden.status).toBe(403);
    }

    const ok = await GET(
      makeReq(`http://localhost:3000/api/orgs/${orgId}/analytics`, adminCookie),
      { params: Promise.resolve({ orgId }) }
    );
    expect(ok.status).toBe(200);
  });

  it("computes org KPIs, prior-period deltas, team/project filters, incomplete history, CSV, and ETag 304", async () => {
    // Insert incomplete-history ticket after ensureMigrated has already run
    await db.insert(tickets).values({
      orgId,
      teamId: teamAId,
      projectId: projAId,
      boardId: boardAId,
      columnId: colATodoId,
      number: 99,
      key: `OA-99`,
      title: "Incomplete OA",
      priority: "none",
      reporterId: adminId,
      createdAt: new Date(Date.now() - 3_600_000),
    });
    invalidateOrgAnalyticsCache(orgId);

    const res = await GET(
      makeReq(`http://localhost:3000/api/orgs/${orgId}/analytics?range=30d`, adminCookie),
      { params: Promise.resolve({ orgId }) }
    );
    expect(res.status).toBe(200);
    const etag = res.headers.get("etag");
    expect(etag).toBeTruthy();

    const data = await res.json();
    expect(data.kpis.throughput.completedCount).toBe(1);
    expect(data.kpis.throughput.deltaPct).toBe(0); // 1 curr vs 1 prior
    expect(data.kpis.leadTime.medianHours).toBe(20);
    expect(data.kpis.cycleTime.medianHours).toBe(10);
    expect(data.kpis.wip.overLimitColumns).toBe(1);
    expect(data.kpis.schedule.overdueCount).toBe(2);
    expect(data.kpis.hygiene.unassignedOpenCount).toBe(2); // OA-99 + Alpha Active 3
    expect(data.kpis.hygiene.incompleteHistoryCount).toBe(1);
    expect(data.teamMatrix.length).toBe(2);
    expect(data.contributors.length).toBeGreaterThanOrEqual(2);

    // Team filter
    const teamBRes = await GET(
      makeReq(
        `http://localhost:3000/api/orgs/${orgId}/analytics?range=90d&teamId=${teamBId}`,
        adminCookie
      ),
      { params: Promise.resolve({ orgId }) }
    );
    const teamBData = await teamBRes.json();
    expect(teamBData.teamMatrix.length).toBe(1);
    expect(teamBData.kpis.throughput.completedCount).toBe(1);

    // CSV export
    const csvRes = await GET(
      makeReq(`http://localhost:3000/api/orgs/${orgId}/analytics?range=30d&format=csv`, adminCookie),
      { params: Promise.resolve({ orgId }) }
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    const csvText = await csvRes.text();
    expect(csvText).toContain("Alpha Team");

    // ETag 304
    const res304 = await GET(
      makeReq(`http://localhost:3000/api/orgs/${orgId}/analytics?range=30d`, adminCookie, etag!),
      { params: Promise.resolve({ orgId }) }
    );
    expect(res304.status).toBe(304);
  });
});
