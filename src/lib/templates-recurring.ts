import { and, asc, desc, eq, lte } from "drizzle-orm";
import { db } from "@/db";
import {
  boards,
  columns,
  recurringTickets,
  ticketSubtasks,
  ticketTemplates,
  type RecurringCadence,
  type TicketPriority,
} from "@/db/schema";
import { AppError, NotFoundError } from "@/lib/errors";
import { requireBoardRole } from "@/lib/rbac";
import { createTicket } from "@/lib/tickets";

export function computeNextRunAt(
  from: Date,
  cadence: RecurringCadence,
  intervalValue: number
): Date {
  const step = Math.max(1, Math.floor(intervalValue));
  const next = new Date(from.getTime());
  if (cadence === "daily") {
    next.setUTCDate(next.getUTCDate() + step);
  } else if (cadence === "weekly") {
    next.setUTCDate(next.getUTCDate() + step * 7);
  } else {
    next.setUTCMonth(next.getUTCMonth() + step);
  }
  return next;
}

export async function listBoardTemplates(actorId: string, boardId: string) {
  await requireBoardRole(actorId, boardId, "viewer");
  return db
    .select()
    .from(ticketTemplates)
    .where(eq(ticketTemplates.boardId, boardId))
    .orderBy(asc(ticketTemplates.name));
}

export async function createBoardTemplate(
  actorId: string,
  boardId: string,
  input: {
    name: string;
    titleTemplate?: string;
    descriptionTemplate?: string;
    priority?: TicketPriority;
    labels?: string[];
    subtasks?: Array<{ title: string }>;
  }
) {
  await requireBoardRole(actorId, boardId, "member");
  const name = input.name.trim();
  if (!name) throw new AppError("Template name is required", 400, "INVALID_TEMPLATE_NAME");

  const subtasks = Array.isArray(input.subtasks)
    ? input.subtasks
        .map((s) => ({ title: String(s.title || "").trim() }))
        .filter((s) => s.title.length > 0)
        .slice(0, 30)
    : [];

  const [created] = await db
    .insert(ticketTemplates)
    .values({
      boardId,
      name: name.slice(0, 120),
      titleTemplate: (input.titleTemplate || "").slice(0, 240),
      descriptionTemplate: (input.descriptionTemplate || "").slice(0, 10000),
      priority: input.priority || "medium",
      labels: Array.isArray(input.labels) ? input.labels.map(String).slice(0, 20) : [],
      subtasks,
      createdById: actorId,
    })
    .returning();

  return created;
}

export async function deleteBoardTemplate(
  actorId: string,
  boardId: string,
  templateId: string
) {
  await requireBoardRole(actorId, boardId, "member");
  const deleted = await db
    .delete(ticketTemplates)
    .where(and(eq(ticketTemplates.id, templateId), eq(ticketTemplates.boardId, boardId)))
    .returning();

  if (deleted.length === 0) throw new NotFoundError("Template not found");
  return { ok: true };
}

export async function listRecurringTickets(actorId: string, boardId: string) {
  await requireBoardRole(actorId, boardId, "viewer");
  return db
    .select()
    .from(recurringTickets)
    .where(eq(recurringTickets.boardId, boardId))
    .orderBy(desc(recurringTickets.createdAt));
}

export async function createRecurringTicket(
  actorId: string,
  boardId: string,
  input: {
    name: string;
    columnId?: string;
    templateId?: string | null;
    title: string;
    description?: string;
    priority?: TicketPriority;
    labels?: string[];
    assigneeId?: string | null;
    cadence: RecurringCadence;
    intervalValue?: number;
    nextRunAt?: string | Date;
    enabled?: boolean;
  }
) {
  await requireBoardRole(actorId, boardId, "member");
  const name = input.name.trim();
  const title = input.title.trim();
  if (!name || !title) {
    throw new AppError("Schedule name and ticket title are required", 400, "INVALID_INPUT");
  }

  let columnId = input.columnId;
  if (!columnId) {
    const [firstCol] = await db
      .select({ id: columns.id })
      .from(columns)
      .where(eq(columns.boardId, boardId))
      .orderBy(asc(columns.position))
      .limit(1);
    if (!firstCol) throw new AppError("Board has no columns", 400, "NO_COLUMNS");
    columnId = firstCol.id;
  }

  const nextRunAt = input.nextRunAt ? new Date(input.nextRunAt) : new Date();
  const intervalValue = Math.max(1, Math.min(365, Math.floor(input.intervalValue ?? 1)));

  const [created] = await db
    .insert(recurringTickets)
    .values({
      boardId,
      columnId,
      templateId: input.templateId ?? null,
      name: name.slice(0, 120),
      title: title.slice(0, 240),
      description: (input.description || "").slice(0, 10000),
      priority: input.priority || "medium",
      labels: Array.isArray(input.labels) ? input.labels.map(String).slice(0, 20) : [],
      assigneeId: input.assigneeId ?? null,
      cadence: input.cadence,
      intervalValue,
      enabled: input.enabled ?? true,
      nextRunAt,
      createdById: actorId,
    })
    .returning();

  return created;
}

export async function toggleRecurringTicket(
  actorId: string,
  boardId: string,
  recurringId: string,
  enabled: boolean
) {
  await requireBoardRole(actorId, boardId, "member");
  const [updated] = await db
    .update(recurringTickets)
    .set({ enabled })
    .where(and(eq(recurringTickets.id, recurringId), eq(recurringTickets.boardId, boardId)))
    .returning();

  if (!updated) throw new NotFoundError("Recurring schedule not found");
  return updated;
}

export async function deleteRecurringTicket(
  actorId: string,
  boardId: string,
  recurringId: string
) {
  await requireBoardRole(actorId, boardId, "member");
  const deleted = await db
    .delete(recurringTickets)
    .where(and(eq(recurringTickets.id, recurringId), eq(recurringTickets.boardId, boardId)))
    .returning();

  if (deleted.length === 0) throw new NotFoundError("Recurring schedule not found");
  return { ok: true };
}

export async function runDueRecurringTickets(now = new Date()): Promise<number> {
  const due = await db
    .select()
    .from(recurringTickets)
    .where(and(eq(recurringTickets.enabled, true), lte(recurringTickets.nextRunAt, now)));

  let createdCount = 0;

  for (const job of due) {
    const nextRun = computeNextRunAt(job.nextRunAt, job.cadence, job.intervalValue);
    // Atomic claim: only one worker advances next_run_at from job.nextRunAt
    const claimed = await db
      .update(recurringTickets)
      .set({
        nextRunAt: nextRun,
        lastRunAt: now,
      })
      .where(
        and(
          eq(recurringTickets.id, job.id),
          eq(recurringTickets.enabled, true),
          eq(recurringTickets.nextRunAt, job.nextRunAt)
        )
      )
      .returning();

    if (claimed.length === 0) continue;

    const actorId = job.createdById;
    if (!actorId) {
      const [board] = await db
        .select({ orgId: boards.orgId })
        .from(boards)
        .where(eq(boards.id, job.boardId))
        .limit(1);
      if (!board) continue;
    }

    if (!actorId) continue;

    const ticket = await createTicket(actorId, job.boardId, {
      columnId: job.columnId,
      title: job.title,
      description: job.description,
      priority: job.priority,
      labels: job.labels,
      assigneeId: job.assigneeId,
      source: "system",
    });

    if (job.templateId) {
      const [tpl] = await db
        .select()
        .from(ticketTemplates)
        .where(eq(ticketTemplates.id, job.templateId))
        .limit(1);
      if (tpl && Array.isArray(tpl.subtasks) && tpl.subtasks.length > 0) {
        await db.insert(ticketSubtasks).values(
          tpl.subtasks.map((st, idx) => ({
            ticketId: ticket.id,
            title: st.title,
            completed: false,
            position: idx,
            createdById: actorId,
          }))
        );
      }
    }

    createdCount++;
  }

  return createdCount;
}
