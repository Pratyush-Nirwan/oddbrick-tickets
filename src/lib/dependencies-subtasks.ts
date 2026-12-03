import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { columns, ticketDependencies, ticketSubtasks, tickets } from "@/db/schema";
import { AppError, NotFoundError } from "@/lib/errors";
import { requireTicketRole } from "@/lib/rbac";
import { realtimeHub } from "@/lib/realtime";
import { recordTicketActivity } from "@/lib/tickets";
import { getColumnStage } from "@/lib/workflow-stages";

export interface DependencyTicketSummary {
  dependencyId: string;
  ticketId: string;
  key: string;
  title: string;
  columnId: string;
  columnName: string;
  isDone: boolean;
}

export async function getTicketDependencies(actorId: string, ticketId: string) {
  await requireTicketRole(actorId, ticketId, "viewer");

  const [blockedByRows, blocksRows] = await Promise.all([
    db
      .select({
        dependencyId: ticketDependencies.id,
        ticketId: tickets.id,
        key: tickets.key,
        title: tickets.title,
        columnId: columns.id,
        columnName: columns.name,
        columnCategory: columns.category,
      })
      .from(ticketDependencies)
      .innerJoin(tickets, eq(tickets.id, ticketDependencies.blockerTicketId))
      .innerJoin(columns, eq(columns.id, tickets.columnId))
      .where(eq(ticketDependencies.blockedTicketId, ticketId)),
    db
      .select({
        dependencyId: ticketDependencies.id,
        ticketId: tickets.id,
        key: tickets.key,
        title: tickets.title,
        columnId: columns.id,
        columnName: columns.name,
        columnCategory: columns.category,
      })
      .from(ticketDependencies)
      .innerJoin(tickets, eq(tickets.id, ticketDependencies.blockedTicketId))
      .innerJoin(columns, eq(columns.id, tickets.columnId))
      .where(eq(ticketDependencies.blockerTicketId, ticketId)),
  ]);

  const toSummary = (r: (typeof blockedByRows)[number]): DependencyTicketSummary => ({
    dependencyId: r.dependencyId,
    ticketId: r.ticketId,
    key: r.key,
    title: r.title,
    columnId: r.columnId,
    columnName: r.columnName,
    isDone: r.columnCategory === "done" || getColumnStage(r.columnName) === "done",
  });

  return {
    blockedBy: blockedByRows.map(toSummary),
    blocks: blocksRows.map(toSummary),
  };
}

async function wouldCreateDependencyCycle(
  blockerId: string,
  blockedId: string
): Promise<boolean> {
  // Adding edge blockerId -> blockedId creates a cycle iff blockerId is reachable from blockedId
  const visited = new Set<string>([blockedId]);
  const queue: string[] = [blockedId];

  while (queue.length > 0) {
    const batch = queue.splice(0, 50);
    const edges = await db
      .select({ next: ticketDependencies.blockedTicketId })
      .from(ticketDependencies)
      .where(inArray(ticketDependencies.blockerTicketId, batch));

    for (const edge of edges) {
      if (edge.next === blockerId) return true;
      if (!visited.has(edge.next)) {
        visited.add(edge.next);
        queue.push(edge.next);
      }
    }
  }

  return false;
}

export async function addTicketDependency(
  actorId: string,
  ticketId: string,
  input: {
    relatedTicketId?: string;
    relatedTicketKey?: string;
    direction: "blocked_by" | "blocks";
  }
) {
  const { ticket: baseTicket } = await requireTicketRole(actorId, ticketId, "member");

  let relatedTicket: typeof tickets.$inferSelect | undefined;
  if (input.relatedTicketId) {
    const rows = await db
      .select()
      .from(tickets)
      .where(eq(tickets.id, input.relatedTicketId))
      .limit(1);
    relatedTicket = rows[0];
  } else if (input.relatedTicketKey) {
    const normalizedKey = input.relatedTicketKey.trim().toUpperCase();
    const rows = await db
      .select()
      .from(tickets)
      .where(and(eq(tickets.orgId, baseTicket.orgId), eq(tickets.key, normalizedKey)))
      .limit(1);
    relatedTicket = rows[0];
  }

  if (!relatedTicket) {
    throw new NotFoundError("Related ticket not found");
  }

  await requireTicketRole(actorId, relatedTicket.id, "member");

  if (relatedTicket.orgId !== baseTicket.orgId) {
    throw new AppError("Dependencies must be within the same organization", 400, "CROSS_ORG_DEPENDENCY");
  }

  if (relatedTicket.id === baseTicket.id) {
    throw new AppError("A ticket cannot depend on itself", 400, "SELF_DEPENDENCY");
  }

  const blockerId = input.direction === "blocked_by" ? relatedTicket.id : baseTicket.id;
  const blockedId = input.direction === "blocked_by" ? baseTicket.id : relatedTicket.id;

  const existing = await db
    .select()
    .from(ticketDependencies)
    .where(
      and(
        eq(ticketDependencies.blockerTicketId, blockerId),
        eq(ticketDependencies.blockedTicketId, blockedId)
      )
    )
    .limit(1);

  if (existing.length > 0) {
    return getTicketDependencies(actorId, ticketId);
  }

  if (await wouldCreateDependencyCycle(blockerId, blockedId)) {
    throw new AppError(
      "Cannot add dependency because it would create a circular dependency cycle",
      400,
      "DEPENDENCY_CYCLE"
    );
  }

  await db.insert(ticketDependencies).values({
    blockerTicketId: blockerId,
    blockedTicketId: blockedId,
    createdById: actorId,
  });

  await recordTicketActivity({
    ticketId: baseTicket.id,
    actorId,
    action: "ticket.dependency_added",
    details: {
      direction: input.direction,
      relatedTicketId: relatedTicket.id,
      relatedTicketKey: relatedTicket.key,
    },
  });

  void realtimeHub
    .publish({
      type: "ticket.updated",
      orgId: baseTicket.orgId,
      teamId: baseTicket.teamId,
      boardId: baseTicket.boardId,
      ticketId: baseTicket.id,
      actorId,
      payload: { dependencyAdded: true },
    })
    .catch(() => undefined);
  if (relatedTicket.boardId !== baseTicket.boardId) {
    void realtimeHub
      .publish({
        type: "ticket.updated",
        orgId: relatedTicket.orgId,
        teamId: relatedTicket.teamId,
        boardId: relatedTicket.boardId,
        ticketId: relatedTicket.id,
        actorId,
        payload: { dependencyAdded: true },
      })
      .catch(() => undefined);
  }

  return getTicketDependencies(actorId, ticketId);
}

export async function removeTicketDependency(
  actorId: string,
  ticketId: string,
  dependencyId: string
) {
  const { ticket } = await requireTicketRole(actorId, ticketId, "member");

  const deleted = await db
    .delete(ticketDependencies)
    .where(
      and(
        eq(ticketDependencies.id, dependencyId),
        or(
          eq(ticketDependencies.blockerTicketId, ticketId),
          eq(ticketDependencies.blockedTicketId, ticketId)
        )
      )
    )
    .returning();

  if (deleted.length === 0) {
    throw new NotFoundError("Dependency not found");
  }

  await recordTicketActivity({
    ticketId: ticket.id,
    actorId,
    action: "ticket.dependency_removed",
    details: { dependencyId },
  });

  void realtimeHub
    .publish({
      type: "ticket.updated",
      orgId: ticket.orgId,
      teamId: ticket.teamId,
      boardId: ticket.boardId,
      ticketId: ticket.id,
      actorId,
      payload: { dependencyRemoved: true },
    })
    .catch(() => undefined);

  return getTicketDependencies(actorId, ticketId);
}

export async function listTicketSubtasks(actorId: string, ticketId: string) {
  await requireTicketRole(actorId, ticketId, "viewer");
  return db
    .select()
    .from(ticketSubtasks)
    .where(eq(ticketSubtasks.ticketId, ticketId))
    .orderBy(asc(ticketSubtasks.position), asc(ticketSubtasks.createdAt));
}

export async function createTicketSubtask(
  actorId: string,
  ticketId: string,
  title: string
) {
  const { ticket } = await requireTicketRole(actorId, ticketId, "member");
  const cleanTitle = title.trim();
  if (!cleanTitle) {
    throw new AppError("Subtask title is required", 400, "INVALID_SUBTASK_TITLE");
  }

  const [maxPosRow] = await db
    .select({ maxPos: sql<number>`coalesce(max(${ticketSubtasks.position}), -1)::int` })
    .from(ticketSubtasks)
    .where(eq(ticketSubtasks.ticketId, ticketId));

  const [subtask] = await db
    .insert(ticketSubtasks)
    .values({
      ticketId,
      title: cleanTitle.slice(0, 240),
      completed: false,
      position: (maxPosRow?.maxPos ?? -1) + 1,
      createdById: actorId,
    })
    .returning();

  await recordTicketActivity({
    ticketId,
    actorId,
    action: "ticket.subtask_added",
    details: { subtaskId: subtask.id, title: subtask.title },
  });

  void realtimeHub
    .publish({
      type: "ticket.updated",
      orgId: ticket.orgId,
      teamId: ticket.teamId,
      boardId: ticket.boardId,
      ticketId: ticket.id,
      actorId,
      payload: { dependencyRemoved: true },
    })
    .catch(() => undefined);

  return subtask;
}

export async function updateTicketSubtask(
  actorId: string,
  ticketId: string,
  subtaskId: string,
  patch: { title?: string; completed?: boolean; position?: number }
) {
  const { ticket } = await requireTicketRole(actorId, ticketId, "member");
  const updates: Record<string, unknown> = { updatedAt: new Date() };

  if (patch.title !== undefined) {
    const clean = patch.title.trim();
    if (!clean) throw new AppError("Subtask title is required", 400, "INVALID_SUBTASK_TITLE");
    updates.title = clean.slice(0, 240);
  }
  if (patch.completed !== undefined) {
    updates.completed = Boolean(patch.completed);
  }
  if (patch.position !== undefined && Number.isFinite(patch.position)) {
    updates.position = Math.max(0, Math.floor(patch.position));
  }

  const [updated] = await db
    .update(ticketSubtasks)
    .set(updates)
    .where(and(eq(ticketSubtasks.id, subtaskId), eq(ticketSubtasks.ticketId, ticketId)))
    .returning();

  if (!updated) {
    throw new NotFoundError("Subtask not found");
  }

  if (patch.completed !== undefined) {
    await recordTicketActivity({
      ticketId,
      actorId,
      action: "ticket.subtask_toggled",
      details: { subtaskId, title: updated.title, completed: updated.completed },
    });
  }

  void realtimeHub
    .publish({
      type: "ticket.updated",
      orgId: ticket.orgId,
      teamId: ticket.teamId,
      boardId: ticket.boardId,
      ticketId: ticket.id,
      actorId,
      payload: { dependencyRemoved: true },
    })
    .catch(() => undefined);

  return updated;
}

export async function deleteTicketSubtask(
  actorId: string,
  ticketId: string,
  subtaskId: string
) {
  const { ticket } = await requireTicketRole(actorId, ticketId, "member");
  const deleted = await db
    .delete(ticketSubtasks)
    .where(and(eq(ticketSubtasks.id, subtaskId), eq(ticketSubtasks.ticketId, ticketId)))
    .returning();

  if (deleted.length === 0) {
    throw new NotFoundError("Subtask not found");
  }

  await recordTicketActivity({
    ticketId,
    actorId,
    action: "ticket.subtask_removed",
    details: { subtaskId, title: deleted[0].title },
  });

  void realtimeHub
    .publish({
      type: "ticket.updated",
      orgId: ticket.orgId,
      teamId: ticket.teamId,
      boardId: ticket.boardId,
      ticketId: ticket.id,
      actorId,
      payload: { dependencyRemoved: true },
    })
    .catch(() => undefined);

  return { ok: true };
}

export async function getTicketMetaCounts(ticketIds: string[]): Promise<
  Record<string, { blockedByCount: number; subtaskTotal: number; subtaskCompleted: number }>
> {
  const result: Record<
    string,
    { blockedByCount: number; subtaskTotal: number; subtaskCompleted: number }
  > = {};
  if (ticketIds.length === 0) return result;

  for (const id of ticketIds) {
    result[id] = { blockedByCount: 0, subtaskTotal: 0, subtaskCompleted: 0 };
  }

  const [blockerRows, subtaskRows] = await Promise.all([
    db
      .select({
        blockedTicketId: ticketDependencies.blockedTicketId,
        columnName: columns.name,
        columnCategory: columns.category,
      })
      .from(ticketDependencies)
      .innerJoin(tickets, eq(tickets.id, ticketDependencies.blockerTicketId))
      .innerJoin(columns, eq(columns.id, tickets.columnId))
      .where(inArray(ticketDependencies.blockedTicketId, ticketIds)),
    db
      .select({
        ticketId: ticketSubtasks.ticketId,
        completed: ticketSubtasks.completed,
      })
      .from(ticketSubtasks)
      .where(inArray(ticketSubtasks.ticketId, ticketIds)),
  ]);

  for (const row of blockerRows) {
    const isDone = row.columnCategory === "done" || getColumnStage(row.columnName) === "done";
    if (!isDone && result[row.blockedTicketId]) {
      result[row.blockedTicketId].blockedByCount += 1;
    }
  }

  for (const row of subtaskRows) {
    const entry = result[row.ticketId];
    if (!entry) continue;
    entry.subtaskTotal += 1;
    if (row.completed) entry.subtaskCompleted += 1;
  }

  return result;
}
