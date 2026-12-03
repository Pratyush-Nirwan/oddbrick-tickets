import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { requireOrgAdmin } from "@/lib/rbac";
import { sanitizeFilename } from "@/lib/platform";
import {
  computeOrgAnalytics,
  formatOrgAnalyticsCsv,
} from "@/lib/analytics/org-analytics";
import { ANALYTICS_RANGES, type AnalyticsRange } from "@/lib/analytics/definitions";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ orgId: string }> }
) {
  try {
    const auth = await requireRequestAuth(req);
    const { orgId } = await context.params;
    await requireOrgAdmin(auth.user.id, orgId);

    const sp = req.nextUrl.searchParams;
    const rawRange = sp.get("range") || "30d";
    const range: AnalyticsRange = ANALYTICS_RANGES.includes(rawRange as AnalyticsRange)
      ? (rawRange as AnalyticsRange)
      : "30d";
    const teamId = sp.get("teamId")?.trim() || null;
    const projectId = sp.get("projectId")?.trim() || null;
    const format = sp.get("format");

    const analytics = await computeOrgAnalytics(orgId, {
      range,
      teamId,
      projectId,
    });

    if (format === "csv") {
      const csv = formatOrgAnalyticsCsv(analytics);
      const filename = sanitizeFilename(`org-analytics-${orgId}-${range}.csv`);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    const ifNoneMatch = req.headers.get("if-none-match");
    if (ifNoneMatch && ifNoneMatch === analytics.etag) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: analytics.etag,
          "Cache-Control": "private, max-age=30",
        },
      });
    }

    return NextResponse.json(analytics, {
      headers: {
        ETag: analytics.etag,
        "Cache-Control": "private, max-age=30",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
