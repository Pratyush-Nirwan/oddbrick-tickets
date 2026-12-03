import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import {
  boards,
  columns,
  orgMembers,
  orgs,
  personalAccessTokens,
  projects,
  sessions,
  teamMembers,
  teams,
  users,
} from "@/db/schema";
import { hashPassword, SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  GET as listTokensRoute,
  POST as createTokenRoute,
} from "@/app/api/auth/tokens/route";
import { DELETE as revokeTokenRoute } from "@/app/api/auth/tokens/[id]/route";
import {
  GET as getBoardTicketsRoute,
  POST as createBoardTicketRoute,
} from "@/app/api/boards/[boardId]/tickets/route";

describe("Personal API Tokens", () => {
  let userAId: string;
  let userASession: string;
  let userACsrf: string;
  let userBSession: string;
  let userBCsrf: string;
  let boardId: string;
  let todoColId: string;

  beforeAll(async () => {
    await ensureMigrated();
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const pw = await hashPassword("PatTest123!");

    const [uA] = await db
      .insert(users)
      .values({ email: `pat-a-${suffix}@example.com`, name: "PAT User A", passwordHash: pw })
      .returning();
    userAId = uA.id;

    const [uB] = await db
      .insert(users)
      .values({ email: `pat-b-${suffix}@example.com`, name: "PAT User B", passwordHash: pw })
      .returning();

    const [org] = await db
      .insert(orgs)
      .values({ name: "PAT Org", slug: `pat-org-${suffix}`, createdById: userAId })
      .returning();

    await db.insert(orgMembers).values([
      { orgId: org.id, userId: userAId, role: "member" },
      { orgId: org.id, userId: uB.id, role: "member" },
    ]);

    const [team] = await db
      .insert(teams)
      .values({ orgId: org.id, name: "PAT Team", slug: `pat-team-${suffix}` })
      .returning();

    await db.insert(teamMembers).values([
      { teamId: team.id, userId: userAId, role: "member" },
      { teamId: team.id, userId: uB.id, role: "member" },
    ]);

    const [project] = await db
      .insert(projects)
      .values({ orgId: org.id, teamId: team.id, name: "PAT Proj", key: `PA${suffix.slice(0, 3).toUpperCase()}` })
      .returning();

    const [board] = await db
      .insert(boards)
      .values({ orgId: org.id, teamId: team.id, projectId: project.id, name: "PAT Board" })
      .returning();
    boardId = board.id;

    const [todo] = await db
      .insert(columns)
      .values({ boardId, name: "Todo", category: "todo", position: 0 })
      .returning();
    todoColId = todo.id;

    userASession = `pat-sess-a-${suffix}`;
    userACsrf = `pat-csrf-a-${suffix}`;
    userBSession = `pat-sess-b-${suffix}`;
    userBCsrf = `pat-csrf-b-${suffix}`;
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await db.insert(sessions).values([
      { id: userASession, userId: userAId, csrfToken: userACsrf, expiresAt },
      { id: userBSession, userId: uB.id, csrfToken: userBCsrf, expiresAt },
    ]);
  });

  function makeSessionReq(
    url: string,
    method: string,
    body?: unknown,
    auth: { session: string; csrf: string } = { session: userASession, csrf: userACsrf }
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

  it("creates, authenticates with read/write scope enforcement, rejects expired/revoked tokens, and enforces ownership", async () => {
    // Create read-only token
    const readRes = await createTokenRoute(
      makeSessionReq("http://localhost:3000/api/auth/tokens", "POST", {
        name: "CI Read",
        scopes: ["read"],
        expiresInDays: 30,
      })
    );
    expect(readRes.status).toBe(201);
    const { token: readTokenMeta, rawToken: readRaw } = await readRes.json();
    expect(readRaw).toMatch(/^pw_pat_/);

    // Read-only Bearer can GET board tickets
    const getOk = await getBoardTicketsRoute(
      new NextRequest(`http://localhost:3000/api/boards/${boardId}/tickets`, {
        method: "GET",
        headers: { authorization: `Bearer ${readRaw}` },
      }),
      { params: Promise.resolve({ boardId }) }
    );
    expect(getOk.status).toBe(200);

    // Read-only Bearer is blocked from POST mutation
    const postBlocked = await createBoardTicketRoute(
      new NextRequest(`http://localhost:3000/api/boards/${boardId}/tickets`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${readRaw}`,
        },
        body: JSON.stringify({ columnId: todoColId, title: "Should fail" }),
      }),
      { params: Promise.resolve({ boardId }) }
    );
    expect(postBlocked.status).toBe(403);

    // Create read+write token
    const writeRes = await createTokenRoute(
      makeSessionReq("http://localhost:3000/api/auth/tokens", "POST", {
        name: "CI Write",
        scopes: ["read", "write"],
        expiresInDays: 90,
      })
    );
    expect(writeRes.status).toBe(201);
    const { token: writeTokenMeta, rawToken: writeRaw } = await writeRes.json();

    // Write Bearer can POST ticket without CSRF
    const postOk = await createBoardTicketRoute(
      new NextRequest(`http://localhost:3000/api/boards/${boardId}/tickets`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${writeRaw}`,
        },
        body: JSON.stringify({ columnId: todoColId, title: "Created via PAT" }),
      }),
      { params: Promise.resolve({ boardId }) }
    );
    expect(postOk.status).toBe(201);

    // List tokens never returns tokenHash
    const listRes = await listTokensRoute(
      makeSessionReq("http://localhost:3000/api/auth/tokens", "GET")
    );
    const listData = await listTokensRoute(
      makeSessionReq("http://localhost:3000/api/auth/tokens", "GET")
    ).then((r) => r.json());
    expect(listRes.status).toBe(200);
    expect(listData.tokens.length).toBeGreaterThanOrEqual(2);
    expect(listData.tokens[0].tokenHash).toBeUndefined();

    // User B cannot revoke User A's token
    const revokeForbidden = await revokeTokenRoute(
      makeSessionReq(
        `http://localhost:3000/api/auth/tokens/${readTokenMeta.id}`,
        "DELETE",
        undefined,
        { session: userBSession, csrf: userBCsrf }
      ),
      { params: Promise.resolve({ id: readTokenMeta.id }) }
    );
    expect(revokeForbidden.status).toBe(404);

    // Expire write token and verify rejection
    await db
      .update(personalAccessTokens)
      .set({ expiresAt: new Date(Date.now() - 10_000) })
      .where(eq(personalAccessTokens.id, writeTokenMeta.id));

    const expiredRes = await getBoardTicketsRoute(
      new NextRequest(`http://localhost:3000/api/boards/${boardId}/tickets`, {
        method: "GET",
        headers: { authorization: `Bearer ${writeRaw}` },
      }),
      { params: Promise.resolve({ boardId }) }
    );
    expect(expiredRes.status).toBe(401);

    // Revoke read token and verify rejection
    const revokeOk = await revokeTokenRoute(
      makeSessionReq(`http://localhost:3000/api/auth/tokens/${readTokenMeta.id}`, "DELETE"),
      { params: Promise.resolve({ id: readTokenMeta.id }) }
    );
    expect(revokeOk.status).toBe(200);

    const revokedRes = await getBoardTicketsRoute(
      new NextRequest(`http://localhost:3000/api/boards/${boardId}/tickets`, {
        method: "GET",
        headers: { authorization: `Bearer ${readRaw}` },
      }),
      { params: Promise.resolve({ boardId }) }
    );
    expect(revokedRes.status).toBe(401);
  });
});

