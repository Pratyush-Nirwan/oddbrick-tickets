import crypto from "node:crypto";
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
  ticketLinks,
  tickets,
  users,
} from "@/db/schema";
import { hashPassword, SESSION_COOKIE_NAME } from "@/lib/auth";
import { createTicket } from "@/lib/tickets";
import {
  GET as listInboundRoute,
  POST as createInboundRoute,
} from "@/app/api/system/integrations/inbound/route";
import { POST as inboundReceiverRoute } from "@/app/api/webhooks/inbound/[provider]/route";

describe("Inbound GitHub & GitLab Webhooks", () => {
  let orgId: string;
  let adminUserId: string;
  let adminSession: string;
  let adminCsrf: string;
  let memberSession: string;
  let memberCsrf: string;
  let boardId: string;
  let reviewColId: string;
  let doneColId: string;
  let ticketId: string;
  let ticketKey: string;

  beforeAll(async () => {
    await ensureMigrated();
    if (!process.env.TOKEN_ENCRYPTION_KEY) {
      process.env.TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
    }
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const pw = await hashPassword("GitHookTest123!");

    const [admin] = await db
      .insert(users)
      .values({ email: `gh-adm-${suffix}@example.com`, name: "GH Admin", passwordHash: pw })
      .returning();
    adminUserId = admin.id;

    const [member] = await db
      .insert(users)
      .values({ email: `gh-mem-${suffix}@example.com`, name: "GH Member", passwordHash: pw })
      .returning();

    const [org] = await db
      .insert(orgs)
      .values({ name: "GH Org", slug: `gh-org-${suffix}`, createdById: adminUserId })
      .returning();
    orgId = org.id;

    await db.insert(orgMembers).values([
      { orgId, userId: adminUserId, role: "admin" },
      { orgId, userId: member.id, role: "member" },
    ]);

    const [team] = await db
      .insert(teams)
      .values({ orgId, name: "GH Team", slug: `gh-team-${suffix}` })
      .returning();

    await db.insert(teamMembers).values([
      { teamId: team.id, userId: adminUserId, role: "lead" },
      { teamId: team.id, userId: member.id, role: "member" },
    ]);

    const [project] = await db
      .insert(projects)
      .values({ orgId, teamId: team.id, name: "GH Proj", key: `GH${suffix.slice(0, 3).toUpperCase()}` })
      .returning();

    const [board] = await db
      .insert(boards)
      .values({ orgId, teamId: team.id, projectId: project.id, name: "GH Board" })
      .returning();
    boardId = board.id;

    const [todoCol] = await db
      .insert(columns)
      .values({ boardId, name: "Todo", category: "todo", position: 0 })
      .returning();
    const [reviewCol] = await db
      .insert(columns)
      .values({ boardId, name: "In Review", category: "active", position: 1 })
      .returning();
    reviewColId = reviewCol.id;
    const [doneCol] = await db
      .insert(columns)
      .values({ boardId, name: "Done", category: "done", position: 2 })
      .returning();
    doneColId = doneCol.id;

    const ticket = await createTicket(adminUserId, boardId, {
      columnId: todoCol.id,
      title: "Fix webhook parser",
    });
    ticketId = ticket.id;
    ticketKey = ticket.key;

    adminSession = `gh-sess-a-${suffix}`;
    adminCsrf = `gh-csrf-a-${suffix}`;
    memberSession = `gh-sess-m-${suffix}`;
    memberCsrf = `gh-csrf-m-${suffix}`;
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

  it("enforces admin RBAC on inbound webhook config and verifies GitHub HMAC + GitLab token", async () => {
    const forbiddenRes = await listInboundRoute(
      makeAdminReq("http://localhost:3000/api/system/integrations/inbound", "GET", undefined, {
        session: memberSession,
        csrf: memberCsrf,
      })
    );
    expect(forbiddenRes.status).toBe(403);

    const createGhRes = await createInboundRoute(
      makeAdminReq("http://localhost:3000/api/system/integrations/inbound", "POST", {
        boardId,
        provider: "github",
        name: "Main Repo",
        secret: "gh-test-secret",
        autoTransition: true,
        reviewColumnId: reviewColId,
        doneColumnId: doneColId,
      })
    );
    expect(createGhRes.status).toBe(201);
    const { webhook: ghHook } = await createGhRes.json();

    // Invalid GitHub signature rejected
    const badPayload = JSON.stringify({
      action: "opened",
      pull_request: {
        html_url: "https://github.com/acme/repo/pull/42",
        title: `${ticketKey}: Fix parser`,
        merged: false,
      },
    });
    const badSigRes = await inboundReceiverRoute(
      new NextRequest(
        `http://localhost:3000/api/webhooks/inbound/github?webhookId=${ghHook.id}`,
        {
          method: "POST",
          headers: { "x-hub-signature-256": "sha256=deadbeef" },
          body: badPayload,
        }
      ),
      { params: Promise.resolve({ provider: "github" }) }
    );
    expect(badSigRes.status).toBe(401);

    // Valid GitHub PR opened -> links PR & transitions to In Review
    const validSig =
      "sha256=" +
      crypto.createHmac("sha256", "gh-test-secret").update(badPayload, "utf8").digest("hex");
    const openRes = await inboundReceiverRoute(
      new NextRequest(
        `http://localhost:3000/api/webhooks/inbound/github?webhookId=${ghHook.id}`,
        {
          method: "POST",
          headers: {
            "x-hub-signature-256": validSig,
            "x-github-event": "pull_request",
          },
          body: badPayload,
        }
      ),
      { params: Promise.resolve({ provider: "github" }) }
    );
    expect(openRes.status).toBe(200);
    const openData = await openRes.json();
    expect(openData.linkedCount).toBe(1);
    expect(openData.transitionedCount).toBe(1);

    const [afterOpen] = await db.select().from(tickets).where(eq(tickets.id, ticketId));
    expect(afterOpen.columnId).toBe(reviewColId);

    const links = await db.select().from(ticketLinks).where(eq(ticketLinks.ticketId, ticketId));
    expect(links.length).toBe(1);
    expect(links[0].externalRef).toBe("acme/repo#42");

    // GitLab MR merged -> links MR & transitions to Done
    const createGlRes = await createInboundRoute(
      makeAdminReq("http://localhost:3000/api/system/integrations/inbound", "POST", {
        boardId,
        provider: "gitlab",
        name: "GitLab Repo",
        secret: "gl-test-token",
        autoTransition: true,
        reviewColumnId: reviewColId,
        doneColumnId: doneColId,
      })
    );
    const { webhook: glHook } = await createGlRes.json();

    const glPayload = JSON.stringify({
      object_kind: "merge_request",
      object_attributes: {
        action: "merge",
        state: "merged",
        url: "https://gitlab.com/acme/repo/-/merge_requests/99",
        title: `Resolve ${ticketKey}`,
      },
    });
    const glRes = await inboundReceiverRoute(
      new NextRequest(
        `http://localhost:3000/api/webhooks/inbound/gitlab?webhookId=${glHook.id}`,
        {
          method: "POST",
          headers: { "x-gitlab-token": "gl-test-token" },
          body: glPayload,
        }
      ),
      { params: Promise.resolve({ provider: "gitlab" }) }
    );
    expect(glRes.status).toBe(200);

    const [afterMerge] = await db.select().from(tickets).where(eq(tickets.id, ticketId));
    expect(afterMerge.columnId).toBe(doneColId);
  });
});
