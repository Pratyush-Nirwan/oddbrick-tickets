import { NextRequest, NextResponse } from "next/server";
import { ensureMigrated } from "@/db";
import { handleApiError } from "@/lib/http";
import { AppError } from "@/lib/errors";
import { submitIntakeTicket } from "@/lib/intake-forms";

export async function POST(req: NextRequest) {
  try {
    await ensureMigrated();
    const body = await req.json();
    const slug = String(body.slug || "").trim();
    if (!slug) {
      throw new AppError("slug is required", 400, "INVALID_INPUT");
    }

    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "local";

    const token =
      req.headers.get("x-intake-token") ||
      (typeof body.token === "string" ? body.token : null);

    const result = await submitIntakeTicket({
      slug,
      token,
      rateKey: `email:${ip}:${slug}`,
      title: String(body.subject || body.title || ""),
      description: typeof body.text === "string" ? body.text : String(body.body || ""),
      submitterEmail: typeof body.from === "string" ? body.from : undefined,
      submitterName: typeof body.fromName === "string" ? body.fromName : undefined,
      sourceLabel: "Email Bridge",
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

