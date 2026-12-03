import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { userPasskeys } from "@/db/schema";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import {
  createAuthChallenge,
  resolveWebAuthnRp,
  toBase64Url,
} from "@/lib/webauthn";

export async function POST(req: NextRequest) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const { rpId, rpName } = resolveWebAuthnRp(req);

    const existing = await db
      .select({
        credentialId: userPasskeys.credentialId,
        transports: userPasskeys.transports,
      })
      .from(userPasskeys)
      .where(eq(userPasskeys.userId, auth.user.id));

    const { challenge } = await createAuthChallenge("webauthn_register", auth.user.id);

    return NextResponse.json({
      options: {
        challenge,
        rp: { id: rpId, name: rpName },
        user: {
          id: toBase64Url(Buffer.from(auth.user.id, "utf8")),
          name: auth.user.email,
          displayName: auth.user.name,
        },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
          { type: "public-key", alg: -8 },
        ],
        timeout: 300_000,
        attestation: "none",
        authenticatorSelection: {
          residentKey: "preferred",
          userVerification: "preferred",
        },
        excludeCredentials: existing.map((item) => ({
          id: item.credentialId,
          type: "public-key",
          transports: item.transports,
        })),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
