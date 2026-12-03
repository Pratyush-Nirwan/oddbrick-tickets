import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { boards, columns, intakeForms, orgMembers, type TicketPriority } from "@/db/schema";
import { AppError, NotFoundError, UnauthorizedError } from "@/lib/errors";
import { createTicket } from "@/lib/tickets";

const intakeRateBuckets = new Map<string, number[]>();

export function hashIntakeToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim(), "utf8").digest("hex");
}

export function verifyIntakeTokenHash(storedHash: string, providedToken: string | null): boolean {
  if (!providedToken || !providedToken.trim()) return false;
  const candidate = hashIntakeToken(providedToken);
  const expectedBuf = Buffer.from(storedHash, "hex");
  const candidateBuf = Buffer.from(candidate, "hex");
  if (expectedBuf.length !== candidateBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, candidateBuf);
}

export function enforceIntakeRateLimit(key: string, maxRequests = 20, windowMs = 60_000): void {
  const now = Date.now();
  const prev = (intakeRateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (prev.length >= maxRequests) {
    throw new AppError("Too many intake submissions. Try again shortly.", 429, "RATE_LIMITED");
  }
  prev.push(now);
  intakeRateBuckets.set(key, prev);
}

export function normalizeIntakeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export async function createIntakeForm(input: {
  orgId: string;
  boardId: string;
  columnId: string;
  slug: string;
  title: string;
  description?: string;
  defaultPriority?: TicketPriority;
  labels?: string[];
  createdById: string;
}) {
  const slug = normalizeIntakeSlug(input.slug);
  const title = input.title.trim();
  if (!slug || !title) {
    throw new AppError("Slug and title are required", 400, "INVALID_INPUT");
  }

  const [board] = await db
    .select()
    .from(boards)
    .where(and(eq(boards.id, input.boardId), eq(boards.orgId, input.orgId)))
    .limit(1);
  if (!board) throw new NotFoundError("Board not found in organization");

  const [col] = await db
    .select()
    .from(columns)
    .where(and(eq(columns.id, input.columnId), eq(columns.boardId, input.boardId)))
    .limit(1);
  if (!col) throw new NotFoundError("Column not found on board");

  const rawToken = `pw_in_${crypto.randomBytes(18).toString("hex")}`;
  const tokenHash = hashIntakeToken(rawToken);

  const [created] = await db
    .insert(intakeForms)
    .values({
      orgId: input.orgId,
      boardId: input.boardId,
      columnId: input.columnId,
      slug,
      title: title.slice(0, 120),
      description: (input.description || "").trim().slice(0, 2000),
      defaultPriority: input.defaultPriority || "medium",
      labels: Array.isArray(input.labels) ? input.labels.map(String).slice(0, 15) : [],
      tokenHash,
      enabled: true,
      createdById: input.createdById,
    })
    .returning();

  return {
    form: {
      id: created.id,
      orgId: created.orgId,
      boardId: created.boardId,
      columnId: created.columnId,
      slug: created.slug,
      title: created.title,
      description: created.description,
      defaultPriority: created.defaultPriority,
      labels: created.labels,
      enabled: created.enabled,
      createdAt: created.createdAt,
    },
    intakeToken: rawToken,
  };
}

export async function submitIntakeTicket(params: {
  slug: string;
  token: string | null;
  rateKey: string;
  title: string;
  description?: string;
  submitterEmail?: string;
  submitterName?: string;
  sourceLabel?: string;
}) {
  enforceIntakeRateLimit(params.rateKey);

  const slug = normalizeIntakeSlug(params.slug);
  const [form] = await db
    .select()
    .from(intakeForms)
    .where(and(eq(intakeForms.slug, slug), eq(intakeForms.enabled, true)))
    .limit(1);

  if (!form) {
    throw new NotFoundError("Intake form not found or disabled");
  }

  if (!verifyIntakeTokenHash(form.tokenHash, params.token)) {
    throw new UnauthorizedError("Invalid intake token");
  }

  const cleanTitle = params.title.trim().slice(0, 200);
  if (!cleanTitle) {
    throw new AppError("Ticket title is required", 400, "INVALID_TITLE");
  }

  let actorId = form.createdById;
  if (!actorId) {
    const [admin] = await db
      .select({ userId: orgMembers.userId })
      .from(orgMembers)
      .where(and(eq(orgMembers.orgId, form.orgId), eq(orgMembers.role, "admin")))
      .limit(1);
    actorId = admin?.userId ?? null;
  }
  if (!actorId) {
    throw new AppError("No active actor available for intake form", 500, "INTAKE_MISCONFIGURED");
  }

  const metaLines: string[] = [];
  if (params.submitterName) metaLines.push(`**Submitted by:** ${params.submitterName.trim().slice(0, 120)}`);
  if (params.submitterEmail) metaLines.push(`**Contact:** ${params.submitterEmail.trim().slice(0, 160)}`);
  if (params.sourceLabel) metaLines.push(`**Source:** ${params.sourceLabel}`);

  const bodyText = (params.description || "").trim().slice(0, 8000);
  const fullDescription =
    metaLines.length > 0 ? `${metaLines.join("  \n")}\n\n---\n\n${bodyText}` : bodyText;

  const ticket = await createTicket(actorId, form.boardId, {
    columnId: form.columnId,
    title: cleanTitle,
    description: fullDescription,
    priority: form.defaultPriority,
    labels: form.labels,
    source: "api",
  });

  return {
    ok: true,
    ticketKey: ticket.key,
  };
}

