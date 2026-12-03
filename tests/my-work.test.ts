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
} from "@/db/schema";
import { archiveTicket, createTicket } from "@/lib/tickets";
import { watchTicket } from "@/lib/watchers";
import { createSession, hashPassword } from "@/lib/auth";
import { GET } from "@/app/api/my-work/route";

function makeReq(url: string, sessionId?: string) {
  const headers = new Headers();
  if (sessionId) {
    headers.set("cookie", `patchwork_session=${sessionId}`);
  }
  return new NextRequest(url, { method: "GET", headers });
}

describe("My Work API", () => {
  let userACookie: string;
  let userBCookie: string;

  beforeAll(async () => {
    const suffix = Date.now();
    const pw = await hashPassword("TestPassword123!");

    const [userA] = await db
      .insert(users)
      .values({ email: `mw-a-${suffix}@example.com`, name: "MW A", passwordHash: pw })
      .returning();
    const [userB] = await db
      .insert(users)
      .values({ email: `mw-b-${suffix}@example.com`, name: "MW B", passwordHash: pw })
      .returning();

    userACookie = (await createSession(userA.id)).id;
    userBCookie = (await createSession(userB.id)).id;

    const [org] = await db
      .insert(orgs)
      .values({ name: `MW Org ${suffix}`, slug: `mw-org-${suffix}` })
      .returning();
    await db.insert(orgMembers).values([
      { orgId: org.id, userId: userA.id, role: "member" },
      { orgId: org.id, userId: userB.id, role: "member" },
    ]);

    const [teamA] = await db
      .insert(teams)
      .values({ orgId: org.id, name: "Team A", slug: `mw-ta-${suffix}` })
      .returning();
    const [teamB] = await db
      .insert(teams)
      .values({ orgId: org.id, name: "Team B", slug: `mw-tb-${suffix}` })
      .returning();

    await db.insert(teamMembers).values([
      { teamId: teamA.id, userId: userA.id, role: "member" },
      { teamId: teamB.id, userId: userB.id, role: "member" },
    ]);

    const [projA] = await db
      .insert(projects)
      .values({ orgId: org.id, teamId: teamA.id, name: "Proj A", key: `MWA${suffix % 100}` })
      .returning();
    const [projB] = await db
      .insert(projects)
      .values({ orgId: org.id, teamId: teamB.id, name: "Proj B", key: `MWB${suffix % 100}` })
      .returning();

    const [boardA] = await db
      .insert(boards)
      .values({ orgId: org.id, teamId: teamA.id, projectId: projA.id, name: "Board A" })
      .returning();
    const [boardB] = await db
      .insert(boards)
      .values({ orgId: org.id, teamId: teamB.id, projectId: projB.id, name: "Board B" })
      .returning();

    const [colATodo] = await db
      .insert(columns)
      .values({ boardId: boardA.id, name: "Todo", position: 0, category: "todo" })
      .returning();
    const [colADone] = await db
      .insert(columns)
      .values({ boardId: boardA.id, name: "Done", position: 1, category: "done" })
      .returning();
    const [colBTodo] = await db
      .insert(columns)
      .values({ boardId: boardB.id, name: "Todo", position: 0, category: "todo" })
      .returning();

    const yesterday = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const inThreeDays = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

    // Overdue ticket for A
    await createTicket(userA.id, boardA.id, {
      columnId: colATodo.id,
      title: "A Overdue",
      priority: "urgent",
      assigneeId: userA.id,
      dueDate: yesterday,
    });

    // Due soon ticket for A
    const soonTicket = await createTicket(userA.id, boardA.id, {
      columnId: colATodo.id,
      title: "A Due Soon",
      priority: "high",
      assigneeId: userA.id,
      dueDate: inThreeDays,
    });
    await watchTicket(userA.id, soonTicket.id);

    // Done ticket for A (should not count as assigned open / overdue)
    await createTicket(userA.id, boardA.id, {
      columnId: colADone.id,
      title: "A Done",
      priority: "low",
      assigneeId: userA.id,
      dueDate: yesterday,
    });

    // Archived ticket for A (excluded from everything)
    const archivedT = await createTicket(userA.id, boardA.id, {
      columnId: colATodo.id,
      title: "A Archived",
      priority: "low",
      assigneeId: userA.id,
      dueDate: yesterday,
    });
    await archiveTicket(userA.id, archivedT.id);

    // Secret ticket in Team B
    await createTicket(userB.id, boardB.id, {
      columnId: colBTodo.id,
      title: "B Secret",
      priority: "urgent",
      assigneeId: userB.id,
      dueDate: yesterday,
    });
  });

  it("requires authentication", async () => {
    const res = await GET(makeReq("http://localhost:3000/api/my-work"));
    expect(res.status).toBe(401);
  });

  it("scopes tickets and counts strictly to accessible teams and excludes done/archived", async () => {
    const resA = await GET(
      makeReq("http://localhost:3000/api/my-work?tab=assigned", userACookie)
    );
    expect(resA.status).toBe(200);
    const dataA = await resA.json();
    expect(dataA.counts.assigned).toBe(2);
    expect(dataA.counts.overdue).toBe(1);
    expect(dataA.counts.due_soon).toBe(1);
    expect(dataA.counts.watching).toBe(3);
    expect(dataA.counts.created).toBe(3);
    expect(dataA.tickets.map((t: { title: string }) => t.title).sort()).toEqual([
      "A Due Soon",
      "A Overdue",
    ]);

    const overdueRes = await GET(
      makeReq("http://localhost:3000/api/my-work?tab=overdue", userACookie)
    );
    const overdueData = await overdueRes.json();
    expect(overdueData.tickets.map((t: { title: string }) => t.title)).toEqual([
      "A Overdue",
    ]);

    const resB = await GET(
      makeReq("http://localhost:3000/api/my-work?tab=assigned", userBCookie)
    );
    const dataB = await resB.json();
    expect(dataB.counts.assigned).toBe(1);
    expect(dataB.tickets[0].title).toBe("B Secret");
  });
});
