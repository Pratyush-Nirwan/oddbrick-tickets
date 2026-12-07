import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError } from "@/lib/http";
import { requireAdminAuth } from "@/lib/system";
import { sanitizeFilename } from "@/lib/platform";
import {
  formatAuditLogsCsv,
  queryAuditLogs,
  recordAuditLog,
} from "@/lib/audit-log";

function parseDateParam(raw: string | null): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function GET(req: NextRequest) {
  try {
    await ensureMigrated();
    const { auth, orgId } = await requireAdminAuth(req);
    const sp = req.nextUrl.searchParams;

    const action = sp.get("action");
    const actorId = sp.get("actorId");
    const from = parseDateParam(sp.get("from"));
    const to = parseDateParam(sp.get("to"));
    const q = sp.get("q");
    const format = sp.get("format");

    if (format === "csv") {
      const result = await queryAuditLogs({
        orgId,
        action,
        actorId,
        from,
        to,
        q,
        page: 1,
        pageSize: 100,
      });

      await recordAuditLog({
        orgId,
        actorId: auth.user.id,
        actorEmail: auth.user.email,
        action: "export.audit_logs",
        targetType: "export",
        targetId: "audit_logs_csv",
        req,
        metadata: {
          rowCount: result.logs.length,
          filters: { action, actorId, q },
        },
      });

      const csv = formatAuditLogsCsv(result.logs);
      const stamp = new Date().toISOString().slice(0, 10);
      const filename = sanitizeFilename(`oddbrick-tickets-audit-logs-${stamp}.csv`, "audit-logs.csv");

      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
        },
      });
    }

    const page = Number(sp.get("page") || "1");
    const pageSize = Number(sp.get("pageSize") || "25");

    const data = await queryAuditLogs({
      orgId,
      action,
      actorId,
      from,
      to,
      q,
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 25,
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
