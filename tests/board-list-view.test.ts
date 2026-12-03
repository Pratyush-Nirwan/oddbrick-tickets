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
import { createTicket } from "@/lib/tickets";
import { createSession, hashPassword } from "@/lib/auth";
import { GET } from "@/app/api/boards/[boardId]/tickets/route";
import {
  validateActiveArgument,
  validatePillArguments,
} from "@/components/command-palette/palette-validation";
import { findCommandDefinition } from "@/lib/commands/registry";
import { parseSlashCommand } from "@/lib/commands/parser";

function makeReq(url: string, sessionToken?: string) {
  const headers = new Headers();
  if (sessionToken) {
    headers.set("cookie", `patchwork_session=${sessionToken}`);
  }
  return new NextRequest(url, { method: "GET", headers });
}

describe("Board List View API & Palette", () => {
  let memberCookie: string;
  let viewerCookie: string;
  let outsiderCookie: string;
  let boardId: string;
  let memberId: string;

  beforeAll(async () => {
    const suffix = Date.now();
    const pw = await hashPassword("TestPassword123!");

    const [member] = await db
      .insert(users)
      .values({ email: `list-member-${suffix}@example.com`, name: "List Member", passwordHash: pw })
      .returning();
    const [viewer] = await db
      .insert(users)
      .values({ email: `list-viewer-${suffix}@example.com`, name: "List Viewer", passwordHash: pw })
      .returning();
    const [outsider] = await db
      .insert(users)
      .values({ email: `list-outsider-${suffix}@example.com`, name: "List Outsider", passwordHash: pw })
      .returning();

    memberId = member.id;
    memberCookie = (await createSession(member.id)).id;
    viewerCookie = (await createSession(viewer.id)).id;
    outsiderCookie = (await createSession(outsider.id)).id;

    const [org] = await db
      .insert(orgs)
      .values({ name: `List Org ${suffix}`, slug: `list-org-${suffix}` })
      .returning();
    await db.insert(orgMembers).values([
      { orgId: org.id, userId: member.id, role: "admin" },
      { orgId: org.id, userId: viewer.id, role: "member" },
    ]);

    const [team] = await db
      .insert(teams)
      .values({ orgId: org.id, name: "List Team", slug: `list-team-${suffix}` })
      .returning();
    await db.insert(teamMembers).values([
      { teamId: team.id, userId: member.id, role: "lead" },
      { teamId: team.id, userId: viewer.id, role: "viewer" },
    ]);

    const [project] = await db
      .insert(projects)
      .values({ orgId: org.id, teamId: team.id, name: "List Proj", key: `LST${suffix % 100}` })
      .returning();
    const [board] = await db
      .insert(boards)
      .values({ orgId: org.id, teamId: team.id, projectId: project.id, name: "List Board" })
      .returning();
    boardId = board.id;

    const [colTodo] = await db
      .insert(columns)
      .values({ boardId, name: "Backlog", position: 0, category: "todo" })
      .returning();
    const [colDone] = await db
      .insert(columns)
      .values({ boardId, name: "Done", position: 1, category: "done" })
      .returning();

    await createTicket(member.id, boardId, {
      columnId: colTodo.id,
      title: "Alpha Urgent",
      priority: "urgent",
      labels: ["bug"],
      assigneeId: member.id,
      dueDate: new Date("2026-06-10T00:00:00Z"),
    });
    await createTicket(member.id, boardId, {
      columnId: colTodo.id,
      title: "Beta Low",
      priority: "low",
      labels: ["docs"],
      dueDate: new Date("2026-06-05T00:00:00Z"),
    });
    await createTicket(member.id, boardId, {
      columnId: colDone.id,
      title: "Gamma High",
      priority: "high",
      labels: ["bug", "ui"],
    });
  });

  it("enforces RBAC on GET /api/boards/[boardId]/tickets", async () => {
    const unauth = await GET(
      makeReq(`http://localhost:3000/api/boards/${boardId}/tickets`),
      { params: Promise.resolve({ boardId }) }
    );
    expect(unauth.status).toBe(401);

    const outsider = await GET(
      makeReq(`http://localhost:3000/api/boards/${boardId}/tickets`, outsiderCookie),
      { params: Promise.resolve({ boardId }) }
    );
    expect(outsider.status).toBe(403);

    const viewer = await GET(
      makeReq(`http://localhost:3000/api/boards/${boardId}/tickets`, viewerCookie),
      { params: Promise.resolve({ boardId }) }
    );
    expect(viewer.status).toBe(200);
    const data = await viewer.json();
    expect(data.total).toBe(3);
  });

  it("supports server-side sorting, filtering, and pagination", async () => {
    const sortedRes = await GET(
      makeReq(
        `http://localhost:3000/api/boards/${boardId}/tickets?sort=priority&dir=asc`,
        memberCookie
      ),
      { params: Promise.resolve({ boardId }) }
    );
    const sorted = await sortedRes.json();
    expect(sorted.tickets.map((t: { priority: string }) => t.priority)).toEqual([
      "urgent",
      "high",
      "low",
    ]);

    const filteredRes = await GET(
      makeReq(
        `http://localhost:3000/api/boards/${boardId}/tickets?label=bug&assignee=${memberId}`,
        memberCookie
      ),
      { params: Promise.resolve({ boardId }) }
    );
    const filtered = await filteredRes.json();
    expect(filtered.total).toBe(1);
    expect(filtered.tickets[0].title).toBe("Alpha Urgent");

    const page1Res = await GET(
      makeReq(
        `http://localhost:3000/api/boards/${boardId}/tickets?limit=2&offset=0`,
        memberCookie
      ),
      { params: Promise.resolve({ boardId }) }
    );
    const page1 = await page1Res.json();
    expect(page1.tickets.length).toBe(2);
    expect(page1.hasMore).toBe(true);

    const page2Res = await GET(
      makeReq(
        `http://localhost:3000/api/boards/${boardId}/tickets?limit=2&offset=2`,
        memberCookie
      ),
      { params: Promise.resolve({ boardId }) }
    );
    const page2 = await page2Res.json();
    expect(page2.tickets.length).toBe(1);
    expect(page2.hasMore).toBe(false);
  });

  it("accepts /view list in command palette validation", () => {
    const def = findCommandDefinition("view")!;
    const parsed = parseSlashCommand("/view list");
    if (!parsed.isCommand) throw new Error("Expected slash command");
    expect(validateActiveArgument(def, parsed)).toBeNull();
    expect(
      validatePillArguments(def, [
        {
          id: "mode",
          kind: "positional",
          key: "mode",
          label: "mode",
          value: "list",
          autocomplete: "view",
        },
      ])
    ).toBeNull();
  });
});
