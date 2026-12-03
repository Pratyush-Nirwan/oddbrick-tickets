import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { requireBoardRole } from "@/lib/rbac";
import { computeBoardAnalytics } from "@/lib/analytics/board-analytics";
import { ANALYTICS_RANGES, type AnalyticsRange } from "@/lib/analytics/definitions";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ boardId: string }> }
) {
  try {
    const auth = await requireRequestAuth(req);
    const { boardId } = await context.params;
    const { role } = await requireBoardRole(auth.user.id, boardId, "viewer");

    const rawRange = req.nextUrl.searchParams.get("range") || "30d";
    const range: AnalyticsRange = ANALYTICS_RANGES.includes(rawRange as AnalyticsRange)
      ? (rawRange as AnalyticsRange)
      : "30d";
    const requestedScope = req.nextUrl.searchParams.get("scope");

    const analytics = await computeBoardAnalytics(boardId, range, {
      userId: auth.user.id,
      role,
      requestedScope,
    });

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
