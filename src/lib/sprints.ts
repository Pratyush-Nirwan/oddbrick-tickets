import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { db } from "@/db";
import { columns, sprints, tickets, type SprintStatus } from "@/db/schema";
import { AppError, NotFoundError } from "@/lib/errors";
import { requireBoardRole, requireTicketRole } from "@/lib/rbac";
import { realtimeHub } from "@/lib/realtime";
import { recordTicketActivity } from "@/lib/tickets";
import { getColumnStage } from "@/lib/workflow-stages";

export async function listBoardSprints(actorId: string, boardId: string) {
  await requireBoardRole(actorId, boardId, "viewer");

  const [sprintRows, ticketRows] = await Promise.all([
    db.select().from(sprints).where(eq(sprints.boardId, boardId)).orderBy(desc(sprints.createdAt)),
    db
      .select({
        sprintId: tickets.sprintId,
        columnName: columns.name,
        columnCategory: columns.category,
      })
      .from(tickets)
      .innerJoin(columns, eq(columns.id, tickets.columnId))
      .where(and(eq(tickets.boardId, boardId), isNull(tickets.archivedAt))),
  ]);

  const counts = new Map<string, { total: number; completed: number }>();
  for (const t of ticketRows) {
    if (!t.sprintId) continue;
    const entry = counts.get(t.sprintId) ?? { total: 0, completed: 0 };
    entry.total += 1;
    if (t.columnCategory === "done" || getColumnStage(t.columnName) === "done") {
      entry.completed += 1;
    }
    counts.set(t.sprintId, entry);
  }

  const orderRank: Record<SprintStatus, number> = { active: 0, upcoming: 1, completed: 2 };

  return sprintRows
    .map((s) => ({
      ...s,
      totalTickets: counts.get(s.id)?.total ?? 0,
      completedTickets: counts.get(s.id)?.completed ?? 0,
    }))
    .sort((a, b) => orderRank[a.status] - orderRank[b.status]);
}

async function ensureNoOtherActiveSprint(boardId: string, excludeSprintId?: string) {
  const existing = await db
    .select({ id: sprints.id, name: sprints.name })
    .from(sprints)
    .where(and(eq(sprints.boardId, boardId), eq(sprints.status, "active")));

  const conflict = existing.find((s) => s.id !== excludeSprintId);
  if (conflict) {
    throw new AppError(
      `Board already has an active sprint (${conflict.name}). Complete it before activating another.`,
      409,
      "ACTIVE_SPRINT_EXISTS"
    );
  }
}

export async function createSprint(
  actorId: string,
  boardId: string,
  input: {
    name: string;
    goal?: string;
    status?: SprintStatus;
    startDate?: string | Date | null;
    endDate?: string | Date | null;
  }
) {
  await requireBoardRole(actorId, boardId, "member");
  const name = input.name.trim();
  if (!name) throw new AppError("Sprint name is required", 400, "INVALID_SPRINT_NAME");

  const status: SprintStatus = input.status || "upcoming";
  if (status === "active") {
    await ensureNoOtherActiveSprint(boardId);
  }

  const startDate = input.startDate ? new Date(input.startDate) : null;
  const endDate = input.endDate ? new Date(input.endDate) : null;
  if (startDate && endDate && endDate < startDate) {
    throw new AppError("Sprint end date must be after start date", 400, "INVALID_DATE_RANGE");
  }

  const [created] = await db
    .insert(sprints)
    .values({
      boardId,
      name: name.slice(0, 120),
      goal: (input.goal || "").trim().slice(0, 500),
      status,
      startDate,
      endDate,
      createdById: actorId,
    })
    .returning();

  return created;
}

export async function updateSprint(
  actorId: string,
  sprintId: string,
  patch: {
    name?: string;
    goal?: string;
    status?: SprintStatus;
    startDate?: string | Date | null;
    endDate?: string | Date | null;
  }
) {
  const [existing] = await db.select().from(sprints).where(eq(sprints.id, sprintId)).limit(1);
  if (!existing) throw new NotFoundError("Sprint not found");

  await requireBoardRole(actorId, existing.boardId, "member");

  if (patch.status === "active" && existing.status !== "active") {
    await ensureNoOtherActiveSprint(existing.boardId, existing.id);
  }

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.name !== undefined) {
    const clean = patch.name.trim();
    if (!clean) throw new AppError("Sprint name is required", 400, "INVALID_SPRINT_NAME");
    updates.name = clean.slice(0, 120);
  }
  if (patch.goal !== undefined) updates.goal = patch.goal.trim().slice(0, 500);
  if (patch.status !== undefined) {
    updates.status = patch.status;
    if (patch.status === "completed" && !existing.completedAt) {
      updates.completedAt = new Date();
    }
  }
  if (patch.startDate !== undefined) {
    updates.startDate = patch.startDate ? new Date(patch.startDate) : null;
  }
  if (patch.endDate !== undefined) {
    updates.endDate = patch.endDate ? new Date(patch.endDate) : null;
  }

  const [updated] = await db
    .update(sprints)
    .set(updates)
    .where(eq(sprints.id, sprintId))
    .returning();

  return updated;
}

export async function completeSprint(
  actorId: string,
  sprintId: string,
  options: { rolloverTargetSprintId?: string | null } = {}
) {
  const [existing] = await db.select().from(sprints).where(eq(sprints.id, sprintId)).limit(1);
  if (!existing) throw new NotFoundError("Sprint not found");

  await requireBoardRole(actorId, existing.boardId, "member");

  let targetSprintId: string | null = null;
  if (options.rolloverTargetSprintId) {
    if (options.rolloverTargetSprintId === sprintId) {
      throw new AppError("Cannot roll over to the same sprint", 400, "INVALID_ROLLOVER_TARGET");
    }
    const [target] = await db
      .select()
      .from(sprints)
      .where(
        and(
          eq(sprints.id, options.rolloverTargetSprintId),
          eq(sprints.boardId, existing.boardId),
          ne(sprints.status, "completed")
        )
      )
      .limit(1);
    if (!target) {
      throw new NotFoundError("Target rollover sprint not found on this board");
    }
    targetSprintId = target.id;
  }

  const sprintTickets = await db
    .select({
      id: tickets.id,
      columnName: columns.name,
      columnCategory: columns.category,
    })
    .from(tickets)
    .innerJoin(columns, eq(columns.id, tickets.columnId))
    .where(
      and(
        eq(tickets.boardId, existing.boardId),
        eq(tickets.sprintId, sprintId),
        isNull(tickets.archivedAt)
      )
    );

  const unfinishedIds = sprintTickets
    .filter((t) => t.columnCategory !== "done" && getColumnStage(t.columnName) !== "done")
    .map((t) => t.id);

  if (unfinishedIds.length > 0) {
    await db
      .update(tickets)
      .set({ sprintId: targetSprintId, updatedAt: new Date() })
      .where(inArray(tickets.id, unfinishedIds));
  }

  const [completed] = await db
    .update(sprints)
    .set({
      status: "completed",
      completedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(sprints.id, sprintId))
    .returning();

  return {
    sprint: completed,
    rolledOverCount: unfinishedIds.length,
    rolloverTargetSprintId: targetSprintId,
  };
}

export async function deleteSprint(actorId: string, sprintId: string) {
  const [existing] = await db.select().from(sprints).where(eq(sprints.id, sprintId)).limit(1);
  if (!existing) throw new NotFoundError("Sprint not found");

  await requireBoardRole(actorId, existing.boardId, "member");
  await db.delete(sprints).where(eq(sprints.id, sprintId));
  return { ok: true };
}

export async function assignTicketToSprint(
  actorId: string,
  ticketId: string,
  sprintId: string | null
) {
  const { ticket } = await requireTicketRole(actorId, ticketId, "member");

  if (sprintId) {
    const [sprint] = await db
      .select()
      .from(sprints)
      .where(and(eq(sprints.id, sprintId), eq(sprints.boardId, ticket.boardId)))
      .limit(1);
    if (!sprint) {
      throw new NotFoundError("Sprint not found on this board");
    }
  }

  const [updated] = await db
    .update(tickets)
    .set({ sprintId, updatedAt: new Date() })
    .where(eq(tickets.id, ticketId))
    .returning();

  await recordTicketActivity({
    ticketId,
    actorId,
    action: "ticket.sprint_changed",
    details: { fromSprintId: ticket.sprintId ?? null, toSprintId: sprintId },
  });

  void realtimeHub
    .publish({
      type: "ticket.updated",
      orgId: ticket.orgId,
      teamId: ticket.teamId,
      boardId: ticket.boardId,
      ticketId,
      actorId,
      payload: { sprintId },
    })
    .catch(() => undefined);

  return updated;
}

export async function getSprintBurndownAndVelocity(
  actorId: string,
  boardId: string,
  sprintId?: string
) {
  await requireBoardRole(actorId, boardId, "viewer");

  const allSprints = await listBoardSprints(actorId, boardId);
  const selectedSprint = sprintId
    ? allSprints.find((s) => s.id === sprintId) ?? null
    : allSprints.find((s) => s.status === "active") ?? allSprints[0] ?? null;

  const velocity = allSprints
    .filter((s) => s.status === "completed")
    .slice(0, 8)
    .reverse()
    .map((s) => ({
      sprintId: s.id,
      name: s.name,
      completedTickets: s.completedTickets,
      totalTickets: s.totalTickets,
    }));

  if (!selectedSprint) {
    return { selectedSprint: null, burndown: [], velocity };
  }

  const sprintTickets = await db
    .select({
      id: tickets.id,
      createdAt: tickets.createdAt,
      updatedAt: tickets.updatedAt,
      columnName: columns.name,
      columnCategory: columns.category,
    })
    .from(tickets)
    .innerJoin(columns, eq(columns.id, tickets.columnId))
    .where(
      and(
        eq(tickets.boardId, boardId),
        eq(tickets.sprintId, selectedSprint.id),
        isNull(tickets.archivedAt)
      )
    );

  const start = selectedSprint.startDate
    ? new Date(selectedSprint.startDate)
    : new Date(selectedSprint.createdAt);
  const end = selectedSprint.endDate
    ? new Date(selectedSprint.endDate)
    : new Date(start.getTime() + 14 * 24 * 60 * 60 * 1000);

  const totalDays = Math.max(
    1,
    Math.min(31, Math.ceil((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1)
  );
  const totalScope = sprintTickets.length;

  const burndown: Array<{ day: string; idealRemaining: number; actualRemaining: number }> = [];
  for (let i = 0; i < totalDays; i++) {
    const dayEnd = new Date(start.getTime() + (i + 1) * 24 * 60 * 60 * 1000);
    const label = new Date(start.getTime() + i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const idealRemaining =
      totalDays === 1
        ? 0
        : Number((totalScope * (1 - i / (totalDays - 1))).toFixed(1));

    const completedByDay = sprintTickets.filter((t) => {
      const isDone = t.columnCategory === "done" || getColumnStage(t.columnName) === "done";
      return isDone && new Date(t.updatedAt) <= dayEnd;
    }).length;

    burndown.push({
      day: label,
      idealRemaining,
      actualRemaining: Math.max(0, totalScope - completedByDay),
    });
  }

  return {
    selectedSprint,
    burndown,
    velocity,
  };
}
