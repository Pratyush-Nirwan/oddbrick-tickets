import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { userPasskeys } from "@/db/schema";
import {
  clearLoginFailures,
  enforceLoginRateLimit,
  issueUserSession,
  recordLoginFailure,
} from "@/lib/auth";
import { attachAuthCookies, handleApiError } from "@/lib/http";
import { AppError, UnauthorizedError } from "@/lib/errors";
import { recordAuditLog } from "@/lib/audit-log";
import { resolveWebAuthnRp, verifyPasskeyAssertion } from "@/lib/webauthn";

export async function POST(req: NextRequest) {
  try {
    await ensureMigrated();
    const body = await req.json();
    const credentialId = String(body.id || body.rawId || "").trim();
    const response = body.response || {};
    const clientDataJSON = String(response.clientDataJSON || "");
    const authenticatorData = String(response.authenticatorData || "");
    const signature = String(response.signature || "");

    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "local";
    const rateKey = `${ip}:passkey:${credentialId.slice(0, 16) || "unknown"}`;
    const { windowMs } = await enforceLoginRateLimit(rateKey);

    try {
      if (!credentialId || !clientDataJSON || !authenticatorData || !signature) {
        throw new AppError("Missing WebAuthn assertion response", 400, "INVALID_WEBAUTHN_PAYLOAD");
      }

      const [passkey] = await db
        .select()
        .from(userPasskeys)
        .where(eq(userPasskeys.credentialId, credentialId))
        .limit(1);

      if (!passkey) {
        throw new UnauthorizedError("Passkey not recognized");
      }

      const { rpId, expectedOrigins } = resolveWebAuthnRp(req);
      const { newCounter } = await verifyPasskeyAssertion({
        rpId,
        expectedOrigins,
        clientDataJSON,
        authenticatorData,
        signature,
        storedPublicKeySpki: passkey.publicKeySpki,
        storedCoseAlg: passkey.coseAlg,
        storedCounter: passkey.counter,
      });

      const auth = await issueUserSession(passkey.userId);
      await db
        .update(userPasskeys)
        .set({ counter: newCounter, lastUsedAt: new Date() })
        .where(eq(userPasskeys.id, passkey.id));

      clearLoginFailures(rateKey);

      await recordAuditLog({
        actorId: auth.user.id,
        actorEmail: auth.user.email,
        action: "auth.passkey.login",
        targetType: "passkey",
        targetId: passkey.id,
        req,
        metadata: { passkeyName: passkey.name },
      });

      const res = NextResponse.json({
        user: auth.user,
        csrfToken: auth.session.csrfToken,
        expiresAt: auth.session.expiresAt,
      });
      return attachAuthCookies(res, auth);
    } catch (err) {
      recordLoginFailure(rateKey, windowMs);
      await recordAuditLog({
        action: "auth.login.failure",
        targetType: "passkey",
        targetId: credentialId.slice(0, 24) || null,
        req,
        metadata: {
          method: "passkey",
          reason: err instanceof Error ? err.message : "Passkey login failed",
        },
      });
      throw err;
    }
  } catch (err) {
    return handleApiError(err);
  }
}
