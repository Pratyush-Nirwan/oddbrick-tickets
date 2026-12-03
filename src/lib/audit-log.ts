import { and, desc, eq, gte, ilike, lte, or, sql, type SQL } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import { AUDIT_ACTIONS, type AuditAction } from "@/lib/audit-actions";

export { AUDIT_ACTIONS, type AuditAction };

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|private.?key|session|csrf|cookie|authorization|credential/i;

export function redactAuditMetadata(
  input: Record<string, unknown> | undefined | null
): Record<string, unknown> {
  if (!input || typeof input !== "object") return {};

  const sanitizeValue = (val: unknown, depth: number): unknown => {
    if (depth > 4) return "[truncated]";
    if (val === null || val === undefined) return val;
    if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
      return val;
    }
    if (val instanceof Date) return val.toISOString();
    if (Array.isArray(val)) {
      return val.slice(0, 50).map((item) => sanitizeValue(item, depth + 1));
    }
    if (typeof val === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (SENSITIVE_KEY_PATTERN.test(k)) {
          out[k] = "[redacted]";
        } else {
          out[k] = sanitizeValue(v, depth + 1);
        }
      }
      return out;
    }
    return String(val);
  };

  return sanitizeValue(input, 0) as Record<string, unknown>;
}

export function extractRequestAuditContext(req?: NextRequest | Request | null): {
  ipAddress: string | null;
  userAgent: string | null;
} {
  if (!req) return { ipAddress: null, userAgent: null };
  const forwarded = req.headers.get("x-forwarded-for");
  const realIp = req.headers.get("x-real-ip");
  const ipAddress = forwarded
    ? forwarded.split(",")[0]?.trim().slice(0, 64) || null
    : realIp?.trim().slice(0, 64) || null;
  const rawUa = req.headers.get("user-agent");
  const userAgent = rawUa ? rawUa.slice(0, 256) : null;
  return { ipAddress, userAgent };
}

export interface RecordAuditLogInput {
  orgId?: string | null;
  actorId?: string | null;
  actorEmail?: string | null;
  action: AuditAction;
  targetType?: string | null;
  targetId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  req?: NextRequest | Request | null;
  metadata?: Record<string, unknown>;
}

type DbLike = Pick<typeof db, "insert">;

export async function recordAuditLog(
  input: RecordAuditLogInput,
  tx?: DbLike
): Promise<void> {
  const ctx = input.req ? extractRequestAuditContext(input.req) : null;
  const row = {
    orgId: input.orgId ?? null,
    actorId: input.actorId ?? null,
    actorEmail: input.actorEmail ?? null,
    action: input.action,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    ipAddress: input.ipAddress ?? ctx?.ipAddress ?? null,
    userAgent: input.userAgent ?? ctx?.userAgent ?? null,
    metadata: redactAuditMetadata(input.metadata),
  };

  if (tx) {
    await tx.insert(auditLogs).values(row);
    return;
  }

  try {
    await db.insert(auditLogs).values(row);
  } catch (err) {
    console.error("[audit-log] Failed to record audit entry:", {
      action: input.action,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export interface QueryAuditLogsParams {
  orgId?: string | null;
  action?: string | null;
  actorId?: string | null;
  from?: Date | null;
  to?: Date | null;
  q?: string | null;
  page?: number;
  pageSize?: number;
}

export async function queryAuditLogs(params: QueryAuditLogsParams) {
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(params.pageSize ?? 25)));
  const conditions: SQL[] = [];

  if (params.orgId) {
    // Include org-scoped events and global/auth events (orgId is null)
    const orgFilter = or(eq(auditLogs.orgId, params.orgId), sql`${auditLogs.orgId} IS NULL`);
    if (orgFilter) conditions.push(orgFilter);
  }
  if (params.action && params.action.trim()) {
    conditions.push(eq(auditLogs.action, params.action.trim()));
  }
  if (params.actorId && params.actorId.trim()) {
    conditions.push(eq(auditLogs.actorId, params.actorId.trim()));
  }
  if (params.from) {
    conditions.push(gte(auditLogs.createdAt, params.from));
  }
  if (params.to) {
    conditions.push(lte(auditLogs.createdAt, params.to));
  }
  if (params.q && params.q.trim()) {
    const pattern = `%${params.q.trim()}%`;
    const searchCond = or(
      ilike(auditLogs.action, pattern),
      ilike(auditLogs.actorEmail, pattern),
      ilike(auditLogs.targetType, pattern),
      ilike(auditLogs.targetId, pattern)
    );
    if (searchCond) conditions.push(searchCond);
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countResult, rows] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(auditLogs)
      .where(whereClause),
    db
      .select()
      .from(auditLogs)
      .where(whereClause)
      .orderBy(desc(auditLogs.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
  ]);

  const total = countResult[0]?.count ?? 0;

  return {
    logs: rows,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function formatAuditLogsCsv(
  rows: Array<{
    id: string;
    createdAt: Date | string;
    action: string;
    actorId: string | null;
    actorEmail: string | null;
    targetType: string | null;
    targetId: string | null;
    ipAddress: string | null;
    metadata: Record<string, unknown>;
  }>
): string {
  const header = [
    "id",
    "created_at",
    "action",
    "actor_id",
    "actor_email",
    "target_type",
    "target_id",
    "ip_address",
    "metadata",
  ].join(",");

  const lines = rows.map((row) =>
    [
      escapeCsvCell(row.id),
      escapeCsvCell(row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt),
      escapeCsvCell(row.action),
      escapeCsvCell(row.actorId),
      escapeCsvCell(row.actorEmail),
      escapeCsvCell(row.targetType),
      escapeCsvCell(row.targetId),
      escapeCsvCell(row.ipAddress),
      escapeCsvCell(JSON.stringify(row.metadata ?? {})),
    ].join(",")
  );

  return [header, ...lines].join("\n") + "\n";
}
