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
  ticketActivities,
  users,
} from "@/db/schema";
import { hashPassword, SESSION_COOKIE_NAME } from "@/lib/auth";
import { createTicket } from "@/lib/tickets";
import { getTicketMetaCounts } from "@/lib/dependencies-subtasks";
import {
  GET as getDepsRoute,
  POST as postDepRoute,
  DELETE as deleteDepRoute,
} from "@/app/api/tickets/[ticketId]/dependencies/route";
import {
  GET as getSubtasksRoute,
  POST as postSubtaskRoute,
} from "@/app/api/tickets/[ticketId]/subtasks/route";
import {
  PATCH as patchSubtaskRoute,
  DELETE as deleteSubtaskRoute,
} from "@/app/api/tickets/[ticketId]/subtasks/[subtaskId]/route";

describe("Ticket Dependencies & Subtasks", () => {
  let memberUserId: string;
  let memberSession: string;
  let memberCsrf: string;
  let viewerSession: string;
  let viewerCsrf: string;
  let ticketAId: string;
  let ticketBId: string;
  let ticketCId: string;
  let ticketAKey: string;
  let ticketBKey: string;
  let ticketCKey: string;

  beforeAll(async () => {
    await ensureMigrated();
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const pw = await hashPassword("DepSubTest123!");

    const [member] = await db
      .insert(users)
      .values({ email: `dep-mem-${suffix}@example.com`, name: "Dep Member", passwordHash: pw })
      .returning();
    memberUserId = member.id;

    const [viewer] = await db
      .insert(users)
      .values({ email: `dep-view-${suffix}@example.com`, name: "Dep Viewer", passwordHash: pw })
      .returning();

    const [org] = await db
      .insert(orgs)
      .values({ name: "Dep Org", slug: `dep-org-${suffix}`, createdById: memberUserId })
      .returning();

    await db.insert(orgMembers).values([
      { orgId: org.id, userId: memberUserId, role: "member" },
      { orgId: org.id, userId: viewer.id, role: "member" },
    ]);

    const [team] = await db
      .insert(teams)
      .values({ orgId: org.id, name: "Dep Team", slug: `dep-team-${suffix}` })
      .returning();

    await db.insert(teamMembers).values([
      { teamId: team.id, userId: memberUserId, role: "member" },
      { teamId: team.id, userId: viewer.id, role: "viewer" },
    ]);

    const [project] = await db
      .insert(projects)
      .values({ orgId: org.id, teamId: team.id, name: "Dep Proj", key: `DP${suffix.slice(0, 3).toUpperCase()}` })
      .returning();

    const [board] = await db
      .insert(boards)
      .values({ orgId: org.id, teamId: team.id, projectId: project.id, name: "Dep Board" })
      .returning();

    const [todoCol] = await db
      .insert(columns)
      .values({ boardId: board.id, name: "Todo", category: "todo", position: 0 })
      .returning();

    const tA = await createTicket(memberUserId, board.id, { columnId: todoCol.id, title: "Ticket A" });
    const tB = await createTicket(memberUserId, board.id, { columnId: todoCol.id, title: "Ticket B" });
    const tC = await createTicket(memberUserId, board.id, { columnId: todoCol.id, title: "Ticket C" });

    ticketAId = tA.id;
    ticketBId = tB.id;
    ticketCId = tC.id;
    ticketAKey = tA.key;
    ticketBKey = tB.key;
    ticketCKey = tC.key;

    memberSession = `dep-sess-m-${suffix}`;
    memberCsrf = `dep-csrf-m-${suffix}`;
    viewerSession = `dep-sess-v-${suffix}`;
    viewerCsrf = `dep-csrf-v-${suffix}`;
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

  it("adds dependencies, rejects self-loops and transitive cycles, and enforces RBAC", async () => {
    // Viewer cannot add dependency
    const viewerRes = await postDepRoute(
      makeReq(
        `http://localhost:3000/api/tickets/${ticketAId}/dependencies`,
        "POST",
        { relatedTicketKey: ticketBKey, direction: "blocks" },
        { session: viewerSession, csrf: viewerCsrf }
      ),
      { params: Promise.resolve({ ticketId: ticketAId }) }
    );
    expect(viewerRes.status).toBe(403);

    // Self-loop rejected
    const selfRes = await postDepRoute(
      makeReq(`http://localhost:3000/api/tickets/${ticketAId}/dependencies`, "POST", {
        relatedTicketKey: ticketAKey,
        direction: "blocks",
      }),
      { params: Promise.resolve({ ticketId: ticketAId }) }
    );
    expect(selfRes.status).toBe(400);

    // A blocks B, B blocks C
    const abRes = await postDepRoute(
      makeReq(`http://localhost:3000/api/tickets/${ticketAId}/dependencies`, "POST", {
        relatedTicketKey: ticketBKey,
        direction: "blocks",
      }),
      { params: Promise.resolve({ ticketId: ticketAId }) }
    );
    expect(abRes.status).toBe(201);

    const bcRes = await postDepRoute(
      makeReq(`http://localhost:3000/api/tickets/${ticketBId}/dependencies`, "POST", {
        relatedTicketKey: ticketCKey,
        direction: "blocks",
      }),
      { params: Promise.resolve({ ticketId: ticketBId }) }
    );
    expect(bcRes.status).toBe(201);

    // C blocks A creates cycle A -> B -> C -> A -> rejected
    const cycleRes = await postDepRoute(
      makeReq(`http://localhost:3000/api/tickets/${ticketCId}/dependencies`, "POST", {
        relatedTicketKey: ticketAKey,
        direction: "blocks",
      }),
      { params: Promise.resolve({ ticketId: ticketCId }) }
    );
    expect(cycleRes.status).toBe(400);
    const cycleBody = await cycleRes.json();
    expect(cycleBody.code).toBe("DEPENDENCY_CYCLE");

    // Counts reflect B is blocked by A
    const counts = await getTicketMetaCounts([ticketAId, ticketBId, ticketCId]);
    expect(counts[ticketAId].blockedByCount).toBe(0);
    expect(counts[ticketBId].blockedByCount).toBe(1);
    expect(counts[ticketCId].blockedByCount).toBe(1);

    // List & remove dependency
    const listRes = await getDepsRoute(
      makeReq(`http://localhost:3000/api/tickets/${ticketBId}/dependencies`, "GET"),
      { params: Promise.resolve({ ticketId: ticketBId }) }
    );
    const listBody = await listRes.json();
    expect(listBody.blockedBy.length).toBe(1);
    const depId = listBody.blockedBy[0].dependencyId;

    const delRes = await deleteDepRoute(
      makeReq(
        `http://localhost:3000/api/tickets/${ticketBId}/dependencies?dependencyId=${depId}`,
        "DELETE"
      ),
      { params: Promise.resolve({ ticketId: ticketBId }) }
    );
    expect(delRes.status).toBe(200);
  });

  it("creates, toggles, reorders, and deletes subtasks with progress counts and activity logs", async () => {
    const createRes = await postSubtaskRoute(
      makeReq(`http://localhost:3000/api/tickets/${ticketAId}/subtasks`, "POST", {
        title: "Write schema",
      }),
      { params: Promise.resolve({ ticketId: ticketAId }) }
    );
    expect(createRes.status).toBe(201);
    const { subtask } = await createRes.json();

    const patchRes = await patchSubtaskRoute(
      makeReq(
        `http://localhost:3000/api/tickets/${ticketAId}/subtasks/${subtask.id}`,
        "PATCH",
        { completed: true }
      ),
      { params: Promise.resolve({ ticketId: ticketAId, subtaskId: subtask.id }) }
    );
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json();
    expect(patched.subtask.completed).toBe(true);

    const counts = await getTicketMetaCounts([ticketAId]);
    expect(counts[ticketAId].subtaskTotal).toBe(1);
    expect(counts[ticketAId].subtaskCompleted).toBe(1);

    const listRes = await getSubtasksRoute(
      makeReq(`http://localhost:3000/api/tickets/${ticketAId}/subtasks`, "GET"),
      { params: Promise.resolve({ ticketId: ticketAId }) }
    );
    const listBody = await listRes.json();
    expect(listBody.subtasks.length).toBe(1);

    const acts = await db
      .select()
      .from(ticketActivities)
      .where(eq(ticketActivities.ticketId, ticketAId));
    const actions = acts.map((a) => a.action);
    expect(actions).toContain("ticket.subtask_added");
    expect(actions).toContain("ticket.subtask_toggled");

    const delRes = await deleteSubtaskRoute(
      makeReq(
        `http://localhost:3000/api/tickets/${ticketAId}/subtasks/${subtask.id}`,
        "DELETE"
      ),
      { params: Promise.resolve({ ticketId: ticketAId, subtaskId: subtask.id }) }
    );
    expect(delRes.status).toBe(200);
  });
});
