import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { intakeForms } from "@/db/schema";
import { handleApiError } from "@/lib/http";
import { NotFoundError } from "@/lib/errors";
import { normalizeIntakeSlug, submitIntakeTicket } from "@/lib/intake-forms";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    await ensureMigrated();
    const { slug: rawSlug } = await params;
    const slug = normalizeIntakeSlug(rawSlug);

    const [form] = await db
      .select({
        slug: intakeForms.slug,
        title: intakeForms.title,
        description: intakeForms.description,
        enabled: intakeForms.enabled,
      })
      .from(intakeForms)
      .where(eq(intakeForms.slug, slug))
      .limit(1);

    if (!form || !form.enabled) {
      throw new NotFoundError("Intake form not found");
    }

    return NextResponse.json({ form });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    await ensureMigrated();
    const { slug } = await params;
    const body = await req.json();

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
      rateKey: `intake:${ip}:${slug}`,
      title: String(body.title || ""),
      description: typeof body.description === "string" ? body.description : "",
      submitterName: typeof body.name === "string" ? body.name : undefined,
      submitterEmail: typeof body.email === "string" ? body.email : undefined,
      sourceLabel: "Public Intake Form",
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

