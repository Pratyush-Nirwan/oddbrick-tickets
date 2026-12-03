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
import { createTicket } from "@/lib/tickets";
import { POST as bulkRoute } from "@/app/api/boards/[boardId]/tickets/bulk/route";
import { GET as listViewsRoute, POST as createViewRoute } from "@/app/api/saved-views/route";
import { DELETE as deleteViewRoute } from "@/app/api/saved-views/[viewId]/route";

describe("Bulk Actions & Saved Views", () => {
  let orgId: string;
  let memberUserId: string;
  let memberSession: string;
  let memberCsrf: string;
  let viewerUserId: string;
  let viewerSession: string;
  let viewerCsrf: string;
  let boardId: string;
  let todoColId: string;
  let activeColId: string;
  let t1Id: string;
  let t2Id: string;

  beforeAll(async () => {
    await ensureMigrated();
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const pw = await hashPassword("BulkViewTest123!");

    const [member] = await db
      .insert(users)
      .values({ email: `bv-m-${suffix}@example.com`, name: "BV Member", passwordHash: pw })
      .returning();
    memberUserId = member.id;

    const [viewer] = await db
      .insert(users)
      .values({ email: `bv-v-${suffix}@example.com`, name: "BV Viewer", passwordHash: pw })
      .returning();
    viewerUserId = viewer.id;

    const [org] = await db
      .insert(orgs)
      .values({ name: "BV Org", slug: `bv-org-${suffix}`, createdById: memberUserId })
      .returning();
    orgId = org.id;

    await db.insert(orgMembers).values([
      { orgId, userId: memberUserId, role: "member" },
      { orgId, userId: viewerUserId, role: "member" },
    ]);

    const [team] = await db
      .insert(teams)
      .values({ orgId, name: "BV Team", slug: `bv-team-${suffix}` })
      .returning();

    await db.insert(teamMembers).values([
      { teamId: team.id, userId: memberUserId, role: "member" },
      { teamId: team.id, userId: viewerUserId, role: "viewer" },
    ]);

    const [project] = await db
      .insert(projects)
      .values({ orgId, teamId: team.id, name: "BV Proj", key: `BV${suffix.slice(0, 3).toUpperCase()}` })
      .returning();

    const [board] = await db
      .insert(boards)
      .values({ orgId, teamId: team.id, projectId: project.id, name: "BV Board" })
      .returning();
    boardId = board.id;

    const [todo] = await db
      .insert(columns)
      .values({ boardId, name: "Todo", category: "todo", position: 0 })
      .returning();
    todoColId = todo.id;

    const [active] = await db
      .insert(columns)
      .values({ boardId, name: "In Progress", category: "active", position: 1 })
      .returning();
    activeColId = active.id;

    const t1 = await createTicket(memberUserId, boardId, { columnId: todoColId, title: "Bulk 1" });
    const t2 = await createTicket(memberUserId, boardId, { columnId: todoColId, title: "Bulk 2" });
    t1Id = t1.id;
    t2Id = t2.id;

    memberSession = `bv-sess-m-${suffix}`;
    memberCsrf = `bv-csrf-m-${suffix}`;
    viewerSession = `bv-sess-v-${suffix}`;
    viewerCsrf = `bv-csrf-v-${suffix}`;
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await db.insert(sessions).values([
      { id: memberSession, userId: memberUserId, csrfToken: memberCsrf, expiresAt },
      { id: viewerSession, userId: viewerUserId, csrfToken: viewerCsrf, expiresAt },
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

  it("executes bulk move, priority, label, and archive with RBAC enforcement", async () => {
    const viewerRes = await bulkRoute(
      makeReq(
        `http://localhost:3000/api/boards/${boardId}/tickets/bulk`,
        "POST",
        { ticketIds: [t1Id, t2Id], action: "priority", priority: "high" },
        { session: viewerSession, csrf: viewerCsrf }
      ),
      { params: Promise.resolve({ boardId }) }
    );
    expect(viewerRes.status).toBe(403);

    const moveRes = await bulkRoute(
      makeReq(`http://localhost:3000/api/boards/${boardId}/tickets/bulk`, "POST", {
        ticketIds: [t1Id, t2Id],
        action: "move",
        columnId: activeColId,
      }),
      { params: Promise.resolve({ boardId }) }
    );
    expect(moveRes.status).toBe(200);
    expect((await moveRes.json()).updatedCount).toBe(2);

    const labelRes = await bulkRoute(
      makeReq(`http://localhost:3000/api/boards/${boardId}/tickets/bulk`, "POST", {
        ticketIds: [t1Id, t2Id],
        action: "label",
        label: "sprint-goal",
      }),
      { params: Promise.resolve({ boardId }) }
    );
    expect(labelRes.status).toBe(200);

    const [row1] = await db.select().from(tickets).where(eq(tickets.id, t1Id));
    expect(row1.columnId).toBe(activeColId);
    expect(row1.labels).toContain("sprint-goal");

    const archiveRes = await bulkRoute(
      makeReq(`http://localhost:3000/api/boards/${boardId}/tickets/bulk`, "POST", {
        ticketIds: [t1Id, t2Id],
        action: "archive",
      }),
      { params: Promise.resolve({ boardId }) }
    );
    expect(archiveRes.status).toBe(200);
    const [archived1] = await db.select().from(tickets).where(eq(tickets.id, t1Id));
    expect(archived1.archivedAt).toBeTruthy();
  });

  it("creates, lists, and enforces ownership on saved views", async () => {
    const createRes = await createViewRoute(
      makeReq("http://localhost:3000/api/saved-views", "POST", {
        orgId,
        boardId,
        name: "My High Priority",
        query: { priority: "high", assignee: "me" },
      })
    );
    expect(createRes.status).toBe(201);
    const { view } = await createViewRoute(
      makeReq("http://localhost:3000/api/saved-views", "POST", {
        orgId,
        boardId,
        name: "Blocked Items",
        query: { search: "blocked" },
      })
    ).then((r) => r.json());

    const listRes = await listViewsRoute(
      makeReq(`http://localhost:3000/api/saved-views?orgId=${orgId}`, "GET")
    );
    const listData = await listRes.json();
    expect(listData.views.length).toBeGreaterThanOrEqual(2);

    // Viewer cannot delete member's saved view
    const delForbidden = await deleteViewRoute(
      makeReq(`http://localhost:3000/api/saved-views/${view.id}`, "DELETE", undefined, {
        session: viewerSession,
        csrf: viewerCsrf,
      }),
      { params: Promise.resolve({ viewId: view.id }) }
    );
    expect(delForbidden.status).toBe(404);

    const delOk = await deleteViewRoute(
      makeReq(`http://localhost:3000/api/saved-views/${view.id}`, "DELETE"),
      { params: Promise.resolve({ viewId: view.id }) }
    );
    expect(delOk.status).toBe(200);
  });
});
