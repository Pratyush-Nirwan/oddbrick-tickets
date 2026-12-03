import { NextRequest, NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { userPasskeys, users } from "@/db/schema";
import { enforceLoginRateLimit } from "@/lib/auth";
import { handleApiError } from "@/lib/http";
import { createAuthChallenge, resolveWebAuthnRp } from "@/lib/webauthn";

export async function POST(req: NextRequest) {
  try {
    await ensureMigrated();
    const body = await req.json().catch(() => ({}));
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "local";
    await enforceLoginRateLimit(`${ip}:${email || "passkey"}`);

    const { rpId } = resolveWebAuthnRp(req);
    let allowCredentials: Array<{
      id: string;
      type: "public-key";
      transports: string[];
    }> = [];

    if (email) {
      const [user] = await db
        .select({ id: users.id, isDeactivated: users.isDeactivated })
        .from(users)
        .where(sql`lower(${users.email}) = lower(${email})`)
        .limit(1);

      if (user && !user.isDeactivated) {
        const creds = await db
          .select({
            credentialId: userPasskeys.credentialId,
            transports: userPasskeys.transports,
          })
          .from(userPasskeys)
          .where(eq(userPasskeys.userId, user.id));

        allowCredentials = creds.map((c) => ({
          id: c.credentialId,
          type: "public-key",
          transports: c.transports,
        }));
      }
    }

    const { challenge } = await createAuthChallenge("webauthn_auth", null, {
      email: email || null,
    });

    return NextResponse.json({
      options: {
        challenge,
        rpId,
        timeout: 300_000,
        userVerification: "preferred",
        allowCredentials,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
