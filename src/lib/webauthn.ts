import crypto from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { authChallenges } from "@/db/schema";
import { AppError } from "@/lib/errors";

export function toBase64Url(buf: Uint8Array | Buffer): string {
  return Buffer.from(buf).toString("base64url");
}

export function fromBase64Url(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

function sha256Buffer(data: Buffer | string): Buffer {
  return crypto.createHash("sha256").update(data).digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function resolveWebAuthnRp(req?: NextRequest | Request | null): {
  rpId: string;
  rpName: string;
  expectedOrigins: string[];
} {
  const envRpId = process.env.WEBAUTHN_RP_ID?.trim();
  const envOrigin = process.env.WEBAUTHN_ORIGIN?.trim();
  const rpName = process.env.WEBAUTHN_RP_NAME?.trim() || "Tickets by Oddbrick";

  if (envRpId && envOrigin) {
    return { rpId: envRpId, rpName, expectedOrigins: [envOrigin] };
  }

  if (req) {
    const hostHeader = req.headers.get("x-forwarded-host") || req.headers.get("host");
    const protoHeader = req.headers.get("x-forwarded-proto");
    let origin = "";
    try {
      const parsed = new URL(req.url);
      if (hostHeader) {
        const proto = protoHeader || parsed.protocol.replace(":", "") || "http";
        origin = `${proto}://${hostHeader}`;
      } else {
        origin = parsed.origin;
      }
      const hostname = new URL(origin).hostname;
      return {
        rpId: envRpId || hostname,
        rpName,
        expectedOrigins: envOrigin ? [envOrigin] : [origin],
      };
    } catch {
      // fall through to localhost default
    }
  }

  return {
    rpId: envRpId || "localhost",
    rpName,
    expectedOrigins: envOrigin ? [envOrigin] : ["http://localhost:3000"],
  };
}

export async function createAuthChallenge(
  kind: "webauthn_register" | "webauthn_auth",
  userId: string | null,
  payload: Record<string, unknown> = {},
  ttlMs = 5 * 60 * 1000
): Promise<{ challenge: string; expiresAt: Date }> {
  // Opportunistic cleanup of expired challenges
  await db.delete(authChallenges).where(lt(authChallenges.expiresAt, new Date())).catch(() => undefined);

  const challenge = toBase64Url(crypto.randomBytes(32));
  const challengeHash = sha256Hex(challenge);
  const expiresAt = new Date(Date.now() + ttlMs);

  await db.insert(authChallenges).values({
    kind,
    userId,
    challengeHash,
    payload,
    expiresAt,
  });

  return { challenge, expiresAt };
}

export async function consumeAuthChallenge(
  kind: "webauthn_register" | "webauthn_auth",
  challenge: string,
  expectedUserId?: string | null
): Promise<{ userId: string | null; payload: Record<string, unknown> }> {
  const challengeHash = sha256Hex(challenge);
  const now = new Date();

  const conditions = [
    eq(authChallenges.kind, kind),
    eq(authChallenges.challengeHash, challengeHash),
    gt(authChallenges.expiresAt, now),
  ];
  if (expectedUserId) {
    conditions.push(eq(authChallenges.userId, expectedUserId));
  }

  const deleted = await db
    .delete(authChallenges)
    .where(and(...conditions))
    .returning();

  if (deleted.length === 0) {
    throw new AppError("Passkey challenge is invalid or expired", 400, "INVALID_CHALLENGE");
  }

  return {
    userId: deleted[0].userId,
    payload: deleted[0].payload,
  };
}

// Minimal RFC 8949 CBOR decoder for WebAuthn attestationObject & COSE keys
export function decodeCbor(buf: Buffer): { value: unknown; offset: number } {
  let offset = 0;

  function readUint(additional: number): number {
    if (additional < 24) return additional;
    if (additional === 24) {
      const v = buf.readUInt8(offset);
      offset += 1;
      return v;
    }
    if (additional === 25) {
      const v = buf.readUInt16BE(offset);
      offset += 2;
      return v;
    }
    if (additional === 26) {
      const v = buf.readUInt32BE(offset);
      offset += 4;
      return v;
    }
    throw new AppError("Unsupported CBOR integer size", 400, "INVALID_WEBAUTHN_PAYLOAD");
  }

  function readItem(): unknown {
    if (offset >= buf.length) {
      throw new AppError("Unexpected end of CBOR payload", 400, "INVALID_WEBAUTHN_PAYLOAD");
    }
    const initial = buf.readUInt8(offset);
    offset += 1;
    const major = initial >> 5;
    const additional = initial & 0x1f;

    switch (major) {
      case 0:
        return readUint(additional);
      case 1:
        return -1 - readUint(additional);
      case 2: {
        const len = readUint(additional);
        const slice = buf.subarray(offset, offset + len);
        offset += len;
        return slice;
      }
      case 3: {
        const len = readUint(additional);
        const str = buf.subarray(offset, offset + len).toString("utf8");
        offset += len;
        return str;
      }
      case 4: {
        const len = readUint(additional);
        const arr: unknown[] = [];
        for (let i = 0; i < len; i++) arr.push(readItem());
        return arr;
      }
      case 5: {
        const len = readUint(additional);
        const map = new Map<unknown, unknown>();
        for (let i = 0; i < len; i++) {
          const k = readItem();
          const v = readItem();
          map.set(k, v);
        }
        return map;
      }
      case 7: {
        if (additional === 20) return false;
        if (additional === 21) return true;
        if (additional === 22) return null;
        return undefined;
      }
      default:
        throw new AppError("Unsupported CBOR major type", 400, "INVALID_WEBAUTHN_PAYLOAD");
    }
  }

  const value = readItem();
  return { value, offset };
}

export function coseKeyToSpki(coseBuf: Buffer): {
  publicKeySpki: string;
  coseAlg: number;
} {
  const { value } = decodeCbor(coseBuf);
  if (!(value instanceof Map)) {
    throw new AppError("Invalid COSE key structure", 400, "INVALID_WEBAUTHN_PAYLOAD");
  }

  const kty = value.get(1);
  const alg = value.get(3);
  if (typeof alg !== "number") {
    throw new AppError("Missing COSE algorithm", 400, "INVALID_WEBAUTHN_PAYLOAD");
  }

  let keyObject: crypto.KeyObject;

  if (kty === 2 && alg === -7) {
    // EC2 P-256 (ES256)
    const crv = value.get(-1);
    const x = value.get(-2);
    const y = value.get(-3);
    if (crv !== 1 || !Buffer.isBuffer(x) || !Buffer.isBuffer(y)) {
      throw new AppError("Invalid EC2 COSE key", 400, "INVALID_WEBAUTHN_PAYLOAD");
    }
    keyObject = crypto.createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: toBase64Url(x),
        y: toBase64Url(y),
      },
      format: "jwk",
    });
  } else if (kty === 3 && alg === -257) {
    // RSA RS256
    const n = value.get(-1);
    const e = value.get(-2);
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e)) {
      throw new AppError("Invalid RSA COSE key", 400, "INVALID_WEBAUTHN_PAYLOAD");
    }
    keyObject = crypto.createPublicKey({
      key: {
        kty: "RSA",
        n: toBase64Url(n),
        e: toBase64Url(e),
      },
      format: "jwk",
    });
  } else if (kty === 1 && alg === -8) {
    // OKP Ed25519 (EdDSA)
    const crv = value.get(-1);
    const x = value.get(-2);
    if (crv !== 6 || !Buffer.isBuffer(x)) {
      throw new AppError("Invalid OKP COSE key", 400, "INVALID_WEBAUTHN_PAYLOAD");
    }
    keyObject = crypto.createPublicKey({
      key: {
        kty: "OKP",
        crv: "Ed25519",
        x: toBase64Url(x),
      },
      format: "jwk",
    });
  } else {
    throw new AppError(`Unsupported COSE key algorithm (${alg})`, 400, "UNSUPPORTED_PASSKEY_ALG");
  }

  const spkiDer = keyObject.export({ type: "spki", format: "der" }) as Buffer;
  return {
    publicKeySpki: toBase64Url(spkiDer),
    coseAlg: alg,
  };
}

function parseClientDataJson(
  clientDataB64u: string,
  expectedType: "webauthn.create" | "webauthn.get",
  expectedOrigins: string[]
): { challenge: string; origin: string } {
  let parsed: { type?: string; challenge?: string; origin?: string };
  try {
    const jsonStr = fromBase64Url(clientDataB64u).toString("utf8");
    parsed = JSON.parse(jsonStr);
  } catch {
    throw new AppError("Malformed WebAuthn clientDataJSON", 400, "INVALID_WEBAUTHN_PAYLOAD");
  }

  if (parsed.type !== expectedType) {
    throw new AppError("Unexpected WebAuthn ceremony type", 400, "INVALID_WEBAUTHN_TYPE");
  }
  if (!parsed.challenge || typeof parsed.challenge !== "string") {
    throw new AppError("Missing WebAuthn challenge", 400, "INVALID_CHALLENGE");
  }
  if (!parsed.origin || !expectedOrigins.includes(parsed.origin)) {
    throw new AppError("WebAuthn origin mismatch", 400, "ORIGIN_MISMATCH");
  }
  return { challenge: parsed.challenge, origin: parsed.origin };
}

function verifyRpIdHashAndFlags(authData: Buffer, rpId: string, requireAtFlag: boolean) {
  if (authData.length < 37) {
    throw new AppError("WebAuthn authData too short", 400, "INVALID_WEBAUTHN_PAYLOAD");
  }
  const rpIdHash = authData.subarray(0, 32);
  const expectedRpHash = sha256Buffer(rpId);
  if (!crypto.timingSafeEqual(rpIdHash, expectedRpHash)) {
    throw new AppError("WebAuthn RP ID mismatch", 400, "RP_ID_MISMATCH");
  }
  const flags = authData.readUInt8(32);
  const userPresent = (flags & 0x01) !== 0;
  const attestedCredData = (flags & 0x40) !== 0;
  if (!userPresent) {
    throw new AppError("User presence flag not set", 400, "USER_NOT_PRESENT");
  }
  if (requireAtFlag && !attestedCredData) {
    throw new AppError("Attested credential data missing", 400, "INVALID_WEBAUTHN_PAYLOAD");
  }
  const signCount = authData.readUInt32BE(33);
  return { flags, signCount };
}

export async function verifyPasskeyRegistration(params: {
  userId: string;
  rpId: string;
  expectedOrigins: string[];
  clientDataJSON: string;
  attestationObject: string;
}): Promise<{
  credentialId: string;
  publicKeySpki: string;
  coseAlg: number;
  counter: number;
}> {
  const clientData = parseClientDataJson(
    params.clientDataJSON,
    "webauthn.create",
    params.expectedOrigins
  );
  await consumeAuthChallenge("webauthn_register", clientData.challenge, params.userId);

  const attBuf = fromBase64Url(params.attestationObject);
  const { value: attObj } = decodeCbor(attBuf);
  if (!(attObj instanceof Map)) {
    throw new AppError("Invalid attestationObject", 400, "INVALID_WEBAUTHN_PAYLOAD");
  }
  const authData = attObj.get("authData");
  if (!Buffer.isBuffer(authData)) {
    throw new AppError("Missing authData in attestationObject", 400, "INVALID_WEBAUTHN_PAYLOAD");
  }

  const { signCount } = verifyRpIdHashAndFlags(authData, params.rpId, true);

  // authData[37..53] = AAGUID (16 bytes), [53..55] = credIdLen (uint16BE)
  if (authData.length < 55) {
    throw new AppError("Attested credential header too short", 400, "INVALID_WEBAUTHN_PAYLOAD");
  }
  const credIdLen = authData.readUInt16BE(53);
  const credIdEnd = 55 + credIdLen;
  if (authData.length <= credIdEnd) {
    throw new AppError("Missing credential ID or COSE key", 400, "INVALID_WEBAUTHN_PAYLOAD");
  }
  const credentialId = toBase64Url(authData.subarray(55, credIdEnd));
  const coseBytes = authData.subarray(credIdEnd);
  const { publicKeySpki, coseAlg } = coseKeyToSpki(coseBytes);

  return {
    credentialId,
    publicKeySpki,
    coseAlg,
    counter: signCount,
  };
}

export async function verifyPasskeyAssertion(params: {
  rpId: string;
  expectedOrigins: string[];
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
  storedPublicKeySpki: string;
  storedCoseAlg: number;
  storedCounter: number;
}): Promise<{ newCounter: number }> {
  const clientData = parseClientDataJson(
    params.clientDataJSON,
    "webauthn.get",
    params.expectedOrigins
  );
  await consumeAuthChallenge("webauthn_auth", clientData.challenge);

  const authData = fromBase64Url(params.authenticatorData);
  const { signCount } = verifyRpIdHashAndFlags(authData, params.rpId, false);

  const clientDataHash = sha256Buffer(fromBase64Url(params.clientDataJSON));
  const signedBytes = Buffer.concat([authData, clientDataHash]);
  const signatureBytes = fromBase64Url(params.signature);

  const keyObject = crypto.createPublicKey({
    key: fromBase64Url(params.storedPublicKeySpki),
    format: "der",
    type: "spki",
  });

  let verifyAlg: string | null = null;
  if (params.storedCoseAlg === -7) verifyAlg = "sha256";
  else if (params.storedCoseAlg === -257) verifyAlg = "RSA-SHA256";
  else if (params.storedCoseAlg === -8) verifyAlg = null;
  else {
    throw new AppError("Unsupported passkey algorithm", 400, "UNSUPPORTED_PASSKEY_ALG");
  }

  const valid = crypto.verify(verifyAlg, signedBytes, keyObject, signatureBytes);
  if (!valid) {
    throw new AppError("Invalid passkey signature", 401, "INVALID_PASSKEY_SIGNATURE");
  }

  if ((params.storedCounter > 0 || signCount > 0) && signCount <= params.storedCounter) {
    throw new AppError("Passkey counter regression detected", 401, "PASSKEY_CLONE_DETECTED");
  }

  return { newCounter: signCount };
}
