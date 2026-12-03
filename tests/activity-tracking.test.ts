import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { eq, asc } from "drizzle-orm";
import { db, pool } from "@/db";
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
import {
  createTicket,
  updateTicket,
  moveTicket,
  archiveTicket,
  restoreTicket,
  recordTicketActivity,
} from "@/lib/tickets";
import { inferColumnCategory } from "@/lib/analytics/definitions";
import { hashPassword } from "@/lib/auth";

describe("Ticket Activity Tracking & Column Categories", () => {
  let actorId: string;
  let secondUserId: string;
  let boardId: string;
  let todoColId: string;
  let activeColId: string;
  let doneColId: string;

  beforeAll(async () => {
    const suffix = Date.now();
    const pw = await hashPassword("TestPassword123!");
    const [u1] = await db
      .insert(users)
      .values({ email: `act1-${suffix}@example.com`, name: "Act One", passwordHash: pw })
      .returning();
    const [u2] = await db
      .insert(users)
      .values({ email: `act2-${suffix}@example.com`, name: "Act Two", passwordHash: pw })
      .returning();
    actorId = u1.id;
    secondUserId = u2.id;

    const [org] = await db
      .insert(orgs)
      .values({ name: `Act Org ${suffix}`, slug: `act-org-${suffix}`, createdById: actorId })
      .returning();
    await db.insert(orgMembers).values([
      { orgId: org.id, userId: actorId, role: "admin" },
      { orgId: org.id, userId: secondUserId, role: "member" },
    ]);

    const [team] = await db
      .insert(teams)
      .values({ orgId: org.id, name: "Act Team", slug: `act-team-${suffix}` })
      .returning();
    await db.insert(teamMembers).values([
      { teamId: team.id, userId: actorId, role: "lead" },
      { teamId: team.id, userId: secondUserId, role: "member", subRole: "developer" },
    ]);

    const [project] = await db
      .insert(projects)
      .values({ orgId: org.id, teamId: team.id, name: "Act Proj", key: `ACT${suffix % 1000}` })
      .returning();

    const [board] = await db
      .insert(boards)
      .values({ orgId: org.id, teamId: team.id, projectId: project.id, name: "Act Board" })
      .returning();
    boardId = board.id;

    const [c1, c2, c3] = await db
      .insert(columns)
      .values([
        { boardId, name: "Backlog", category: "todo", position: 0 },
        { boardId, name: "In Progress", category: "active", position: 1 },
        { boardId, name: "Done", category: "done", position: 2 },
      ])
      .returning();
    todoColId = c1.id;
    activeColId = c2.id;
    doneColId = c3.id;
  });

  it("logs structured schemaVersion=1 activities for create, multi-field update, no-ops, moves, archive, and restore", async () => {
    const created = await createTicket(actorId, boardId, {
      columnId: todoColId,
      title: "Activity test ticket",
      priority: "medium",
      source: "command",
    });

    // Multi-field update -> one row per field
    await updateTicket(actorId, created.id, {
      priority: "high",
      assigneeId: secondUserId,
      dueDate: new Date("2026-12-15T00:00:00Z"),
      title: "Activity test ticket updated",
      source: "inline",
    });

    // No-op update -> logs nothing
    const beforeNoop = await db
      .select()
      .from(ticketActivities)
      .where(eq(ticketActivities.ticketId, created.id));
    await updateTicket(actorId, created.id, { priority: "high", source: "api" });
    const afterNoop = await db
      .select()
      .from(ticketActivities)
      .where(eq(ticketActivities.ticketId, created.id));
    expect(afterNoop.length).toBe(beforeNoop.length);

    // Same-column reorder -> logs nothing
    await moveTicket(actorId, created.id, {
      targetColumnId: todoColId,
      targetPosition: 0,
      source: "drag",
    });
    const afterReorder = await db
      .select()
      .from(ticketActivities)
      .where(eq(ticketActivities.ticketId, created.id));
    expect(afterReorder.length).toBe(beforeNoop.length);

    // Cross-column moves
    await moveTicket(actorId, created.id, { targetColumnId: activeColId, source: "drag" });
    await moveTicket(actorId, created.id, { targetColumnId: doneColId, source: "command" });

    // Archive & Restore
    await archiveTicket(actorId, created.id, "command");
    await restoreTicket(actorId, created.id, "api");

    const rows = await db
      .select()
      .from(ticketActivities)
      .where(eq(ticketActivities.ticketId, created.id))
      .orderBy(asc(ticketActivities.createdAt));

    const actions = rows.map((r) => r.action);
    expect(actions[0]).toBe("ticket.created");
    expect(actions.slice(1, 5).sort()).toEqual([
      "ticket.assignee_changed",
      "ticket.due_date_changed",
      "ticket.priority_changed",
      "ticket.updated",
    ]);
    expect(actions.slice(5)).toEqual([
      "ticket.moved",
      "ticket.moved",
      "ticket.archived",
      "ticket.restored",
    ]);

    expect(rows[0].details).toMatchObject({
      schemaVersion: 1,
      columnId: todoColId,
      columnName: "Backlog",
      source: "command",
    });
    expect(rows[1].details).toMatchObject({
      schemaVersion: 1,
      from: "medium",
      to: "high",
      source: "inline",
    });
    expect(rows[5].details).toMatchObject({
      schemaVersion: 1,
      fromColumnId: todoColId,
      toColumnId: activeColId,
      fromColumnName: "Backlog",
      toColumnName: "In Progress",
      source: "drag",
    });
    expect(rows[6].details).toMatchObject({
      schemaVersion: 1,
      fromColumnId: activeColId,
      toColumnId: doneColId,
      source: "command",
    });
  });

  it("rolls back activity rows when the enclosing transaction fails", async () => {
    const ticket = await createTicket(actorId, boardId, {
      columnId: todoColId,
      title: "Rollback check",
    });

    await expect(
      db.transaction(async (tx) => {
        await recordTicketActivity(
          {
            ticketId: ticket.id,
            actorId,
            action: "ticket.priority_changed",
            details: { from: "medium", to: "urgent", source: "api" },
          },
          tx
        );
        throw new Error("Simulated failure");
      })
    ).rejects.toThrow("Simulated failure");

    const rows = await db
      .select()
      .from(ticketActivities)
      .where(eq(ticketActivities.ticketId, ticket.id));
    expect(rows.map((r) => r.action)).toEqual(["ticket.created"]);
  });

  it("backfills synthetic ticket.created rows idempotently when missing", async () => {
    const ticket = await createTicket(actorId, boardId, {
      columnId: activeColId,
      title: "Backfill target",
    });
    await db
      .delete(ticketActivities)
      .where(eq(ticketActivities.ticketId, ticket.id));

    const sqlPath = path.join(
      process.cwd(),
      "drizzle/0013_backfill_ticket_created_activities.sql"
    );
    const backfillSql = fs.readFileSync(sqlPath, "utf8");
    await pool.query(backfillSql);
    // Run twice to confirm idempotency
    await pool.query(backfillSql);

    const rows = await db
      .select()
      .from(ticketActivities)
      .where(eq(ticketActivities.ticketId, ticket.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe("ticket.created");
    expect(rows[0].details).toMatchObject({
      schemaVersion: 1,
      columnId: activeColId,
      source: "backfill",
      synthetic: true,
    });
  });

  it("infers column categories deterministically and enforces single activity writer across src/", () => {
    expect(inferColumnCategory("Backlog", 0, 4)).toBe("todo");
    expect(inferColumnCategory("In Progress", 1, 4)).toBe("active");
    expect(inferColumnCategory("Shipped", 2, 4)).toBe("done");
    expect(inferColumnCategory("Custom Final", 3, 4)).toBe("done");

    // Static check: no direct .insert(ticketActivities) outside src/lib/tickets.ts
    const srcRoot = path.join(process.cwd(), "src");
    const violations: string[] = [];
    function scan(dir: string) {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) scan(full);
        else if (/\.(ts|tsx)$/.test(ent.name)) {
          const rel = path.relative(process.cwd(), full).replace(/\\/g, "/");
          if (rel === "src/lib/tickets.ts") continue;
          const body = fs.readFileSync(full, "utf8");
          if (/\.insert\(\s*ticketActivities\s*\)/.test(body)) {
            violations.push(rel);
          }
        }
      }
    }
    scan(srcRoot);
    expect(violations).toEqual([]);
  });
});
