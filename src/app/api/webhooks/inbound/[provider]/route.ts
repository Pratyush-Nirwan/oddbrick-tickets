import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError } from "@/lib/http";
import { AppError } from "@/lib/errors";
import { processInboundGitWebhook } from "@/lib/inbound-git-webhooks";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ provider: string }> }
) {
  try {
    await ensureMigrated();
    const { provider } = await params;
    if (provider !== "github" && provider !== "gitlab") {
      throw new AppError("Unsupported webhook provider", 404, "PROVIDER_NOT_FOUND");
    }

    const webhookId = req.nextUrl.searchParams.get("webhookId")?.trim() || "";
    if (!webhookId) {
      throw new AppError("webhookId query parameter is required", 400, "MISSING_WEBHOOK_ID");
    }

    const rawBody = await req.text();
    const result = await processInboundGitWebhook({
      webhookId,
      provider,
      rawBody,
      signatureHeader: req.headers.get("x-hub-signature-256"),
      gitlabTokenHeader: req.headers.get("x-gitlab-token"),
      eventHeader: req.headers.get("x-github-event") || req.headers.get("x-gitlab-event"),
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

