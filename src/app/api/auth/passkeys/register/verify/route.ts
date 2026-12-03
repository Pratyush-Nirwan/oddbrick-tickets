import { NextRequest, NextResponse } from "next/server";
import { db, ensureMigrated } from "@/db";
import { userPasskeys } from "@/db/schema";
import { handleApiError, requireRequestAuth } from "@/lib/http";
import { AppError } from "@/lib/errors";
import { recordAuditLog } from "@/lib/audit-log";
import { resolveWebAuthnRp, verifyPasskeyRegistration } from "@/lib/webauthn";

export async function POST(req: NextRequest) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req);
    const body = await req.json();

    const response = body.response || {};
    const clientDataJSON = String(response.clientDataJSON || "");
    const attestationObject = String(response.attestationObject || "");
    const transports = Array.isArray(response.transports)
      ? response.transports.map((t: unknown) => String(t)).slice(0, 8)
      : [];
    const name = String(body.name || "Passkey").trim().slice(0, 80) || "Passkey";

    if (!clientDataJSON || !attestationObject) {
      throw new AppError("Missing WebAuthn registration response", 400, "INVALID_WEBAUTHN_PAYLOAD");
    }

    const { rpId, expectedOrigins } = resolveWebAuthnRp(req);
    const verified = await verifyPasskeyRegistration({
      userId: auth.user.id,
      rpId,
      expectedOrigins,
      clientDataJSON,
      attestationObject,
    });

    const [created] = await db
      .insert(userPasskeys)
      .values({
        userId: auth.user.id,
        credentialId: verified.credentialId,
        publicKeySpki: verified.publicKeySpki,
        coseAlg: verified.coseAlg,
        counter: verified.counter,
        transports,
        name,
      })
      .returning({
        id: userPasskeys.id,
        name: userPasskeys.name,
        coseAlg: userPasskeys.coseAlg,
        transports: userPasskeys.transports,
        lastUsedAt: userPasskeys.lastUsedAt,
        createdAt: userPasskeys.createdAt,
      });

    await recordAuditLog({
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "passkey.registered",
      targetType: "passkey",
      targetId: created.id,
      req,
      metadata: { name: created.name, coseAlg: created.coseAlg },
    });

    return NextResponse.json({ passkey: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
