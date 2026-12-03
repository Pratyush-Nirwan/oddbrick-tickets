import crypto from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { auditLogs, sessions, userPasskeys, users } from "@/db/schema";
import { hashPassword, SESSION_COOKIE_NAME } from "@/lib/auth";
import { toBase64Url } from "@/lib/webauthn";
import { POST as registerOptionsRoute } from "@/app/api/auth/passkeys/register/options/route";
import { POST as registerVerifyRoute } from "@/app/api/auth/passkeys/register/verify/route";
import { POST as loginOptionsRoute } from "@/app/api/auth/passkeys/login/options/route";
import { POST as loginVerifyRoute } from "@/app/api/auth/passkeys/login/verify/route";
import { GET as listPasskeysRoute } from "@/app/api/auth/passkeys/route";
import {
  PATCH as renamePasskeyRoute,
  DELETE as deletePasskeyRoute,
} from "@/app/api/auth/passkeys/[id]/route";

function cborBytes(buf: Buffer): Buffer {
  if (buf.length < 24) return Buffer.concat([Buffer.from([0x40 | buf.length]), buf]);
  return Buffer.concat([Buffer.from([0x58, buf.length]), buf]);
}

function cborText(str: string): Buffer {
  const b = Buffer.from(str, "utf8");
  if (b.length < 24) return Buffer.concat([Buffer.from([0x60 | b.length]), b]);
  return Buffer.concat([Buffer.from([0x78, b.length]), b]);
}

function encodeTestCoseEc2Key(publicKey: crypto.KeyObject): Buffer {
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const x = Buffer.from(jwk.x, "base64url");
  const y = Buffer.from(jwk.y, "base64url");
  // CBOR map(5): { 1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y }
  return Buffer.concat([
    Buffer.from([0xa5]),
    Buffer.from([0x01, 0x02]), // 1 -> 2
    Buffer.from([0x03, 0x26]), // 3 -> -7
    Buffer.from([0x20, 0x01]), // -1 -> 1
    Buffer.from([0x21]),
    cborBytes(x), // -2 -> x
    Buffer.from([0x22]),
    cborBytes(y), // -3 -> y
  ]);
}

function buildTestAttestationObject(
  rpId: string,
  credId: Buffer,
  coseKey: Buffer,
  signCount = 0
): string {
  const rpIdHash = crypto.createHash("sha256").update(rpId).digest();
  const flags = Buffer.from([0x41]); // UP (0x01) + AT (0x40)
  const counterBuf = Buffer.alloc(4);
  counterBuf.writeUInt32BE(signCount, 0);
  const aaguid = Buffer.alloc(16, 0);
  const credIdLen = Buffer.alloc(2);
  credIdLen.writeUInt16BE(credId.length, 0);

  const authData = Buffer.concat([rpIdHash, flags, counterBuf, aaguid, credIdLen, credId, coseKey]);
  // CBOR map(3): { "fmt": "none", "attStmt": {}, "authData": authData }
  const attObj = Buffer.concat([
    Buffer.from([0xa3]),
    cborText("fmt"),
    cborText("none"),
    cborText("attStmt"),
    Buffer.from([0xa0]),
    cborText("authData"),
    cborBytes(authData),
  ]);
  return toBase64Url(attObj);
}

function buildTestAuthData(rpId: string, signCount: number): Buffer {
  const rpIdHash = crypto.createHash("sha256").update(rpId).digest();
  const flags = Buffer.from([0x01]); // UP
  const counterBuf = Buffer.alloc(4);
  counterBuf.writeUInt32BE(signCount, 0);
  return Buffer.concat([rpIdHash, flags, counterBuf]);
}

describe("Passkeys (WebAuthn)", () => {
  let userAId: string;
  let userASession: string;
  let userACsrf: string;
  let userBId: string;
  let userBSession: string;
  let userBCsrf: string;

  beforeAll(async () => {
    await ensureMigrated();
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const pw = await hashPassword("PasskeyTest123!");

    const [uA] = await db
      .insert(users)
      .values({ email: `pk-a-${suffix}@example.com`, name: "Passkey User A", passwordHash: pw })
      .returning();
    userAId = uA.id;

    const [uB] = await db
      .insert(users)
      .values({ email: `pk-b-${suffix}@example.com`, name: "Passkey User B", passwordHash: pw })
      .returning();
    userBId = uB.id;

    userASession = `pk-sess-a-${suffix}`;
    userACsrf = `pk-csrf-a-${suffix}`;
    userBSession = `pk-sess-b-${suffix}`;
    userBCsrf = `pk-csrf-b-${suffix}`;
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await db.insert(sessions).values([
      { id: userASession, userId: userAId, csrfToken: userACsrf, expiresAt },
      { id: userBSession, userId: userBId, csrfToken: userBCsrf, expiresAt },
    ]);
  });

  function makeJsonReq(
    url: string,
    method: string,
    body?: unknown,
    auth?: { session: string; csrf: string }
  ): NextRequest {
    const headers = new Headers({
      "content-type": "application/json",
      host: "localhost:3000",
    });
    if (auth) {
      headers.set("cookie", `${SESSION_COOKIE_NAME}=${auth.session}`);
      headers.set("x-csrf-token", auth.csrf);
    }
    return new NextRequest(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  it("registers a passkey, authenticates with signature verification, and enforces counter & ownership", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", {
      namedCurve: "P-256",
    });
    const credIdBuf = crypto.randomBytes(32);
    const credId = toBase64Url(credIdBuf);
    const coseKey = encodeTestCoseEc2Key(publicKey);

    // 1. Registration options
    const regOptRes = await registerOptionsRoute(
      makeJsonReq("http://localhost:3000/api/auth/passkeys/register/options", "POST", {}, {
        session: userASession,
        csrf: userACsrf,
      })
    );
    expect(regOptRes.status).toBe(200);
    const { options: regOpts } = await regOptRes.json();
    expect(regOpts.rp.id).toBe("localhost");

    // 2. Origin mismatch rejected (note: consumes challenge, so test after getting fresh challenge)
    const badClientData = toBase64Url(
      Buffer.from(
        JSON.stringify({
          type: "webauthn.create",
          challenge: regOpts.challenge,
          origin: "https://evil.example.com",
        })
      )
    );
    const badOriginRes = await registerVerifyRoute(
      makeJsonReq(
        "http://localhost:3000/api/auth/passkeys/register/verify",
        "POST",
        {
          name: "Bad Origin Key",
          response: {
            clientDataJSON: badClientData,
            attestationObject: buildTestAttestationObject("localhost", credIdBuf, coseKey, 1),
          },
        },
        { session: userASession, csrf: userACsrf }
      )
    );
    expect(badOriginRes.status).toBe(400);

    // 3. Valid registration
    const regOptRes2 = await registerOptionsRoute(
      makeJsonReq("http://localhost:3000/api/auth/passkeys/register/options", "POST", {}, {
        session: userASession,
        csrf: userACsrf,
      })
    );
    const { options: regOpts2 } = await regOptRes2.json();
    const regClientData = toBase64Url(
      Buffer.from(
        JSON.stringify({
          type: "webauthn.create",
          challenge: regOpts2.challenge,
          origin: "http://localhost:3000",
        })
      )
    );

    const regVerifyRes = await registerVerifyRoute(
      makeJsonReq(
        "http://localhost:3000/api/auth/passkeys/register/verify",
        "POST",
        {
          name: "MacBook Touch ID",
          response: {
            clientDataJSON: regClientData,
            attestationObject: buildTestAttestationObject("localhost", credIdBuf, coseKey, 1),
            transports: ["internal"],
          },
        },
        { session: userASession, csrf: userACsrf }
      )
    );
    expect(regVerifyRes.status).toBe(201);
    const { passkey } = await regVerifyRes.json();
    expect(passkey.name).toBe("MacBook Touch ID");

    // 4. Replay of same registration challenge fails
    const replayRes = await registerVerifyRoute(
      makeJsonReq(
        "http://localhost:3000/api/auth/passkeys/register/verify",
        "POST",
        {
          name: "Replay",
          response: {
            clientDataJSON: regClientData,
            attestationObject: buildTestAttestationObject("localhost", credIdBuf, coseKey, 1),
          },
        },
        { session: userASession, csrf: userACsrf }
      )
    );
    expect(replayRes.status).toBe(400);

    // 5. Passwordless login options & valid assertion
    const loginOptRes = await loginOptionsRoute(
      makeJsonReq("http://localhost:3000/api/auth/passkeys/login/options", "POST", {})
    );
    expect(loginOptRes.status).toBe(200);
    const { options: loginOpts } = await loginOptRes.json();

    const authClientJsonBuf = Buffer.from(
      JSON.stringify({
        type: "webauthn.get",
        challenge: loginOpts.challenge,
        origin: "http://localhost:3000",
      })
    );
    const authDataBuf = buildTestAuthData("localhost", 2);
    const signedData = Buffer.concat([
      authDataBuf,
      crypto.createHash("sha256").update(authClientJsonBuf).digest(),
    ]);
    const sig = crypto.sign("sha256", signedData, privateKey);

    const loginVerifyRes = await loginVerifyRoute(
      makeJsonReq("http://localhost:3000/api/auth/passkeys/login/verify", "POST", {
        id: credId,
        rawId: credId,
        response: {
          clientDataJSON: toBase64Url(authClientJsonBuf),
          authenticatorData: toBase64Url(authDataBuf),
          signature: toBase64Url(sig),
        },
      })
    );
    expect(loginVerifyRes.status).toBe(200);
    const loginData = await loginVerifyRes.json();
    expect(loginData.user.id).toBe(userAId);

    // Check audit log recorded auth.passkey.login
    const pkLogs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "auth.passkey.login"));
    expect(pkLogs.length).toBeGreaterThanOrEqual(1);

    // 6. Counter regression (signCount = 1 <= stored 2) rejected
    const loginOptRes2 = await loginOptionsRoute(
      makeJsonReq("http://localhost:3000/api/auth/passkeys/login/options", "POST", {})
    );
    const { options: loginOpts2 } = await loginOptRes2.json();
    const authClientJsonBuf2 = Buffer.from(
      JSON.stringify({
        type: "webauthn.get",
        challenge: loginOpts2.challenge,
        origin: "http://localhost:3000",
      })
    );
    const staleAuthData = buildTestAuthData("localhost", 1);
    const staleSigned = Buffer.concat([
      staleAuthData,
      crypto.createHash("sha256").update(authClientJsonBuf2).digest(),
    ]);
    const staleSig = crypto.sign("sha256", staleSigned, privateKey);

    const staleRes = await loginVerifyRoute(
      makeJsonReq("http://localhost:3000/api/auth/passkeys/login/verify", "POST", {
        id: credId,
        rawId: credId,
        response: {
          clientDataJSON: toBase64Url(authClientJsonBuf2),
          authenticatorData: toBase64Url(staleAuthData),
          signature: toBase64Url(staleSig),
        },
      })
    );
    expect(staleRes.status).toBe(401);

    // 7. Ownership check: User B cannot rename or delete User A's passkey
    const listRes = await listPasskeysRoute(
      makeJsonReq("http://localhost:3000/api/auth/passkeys", "GET", undefined, {
        session: userASession,
        csrf: userACsrf,
      })
    );
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.passkeys.some((p: { id: string }) => p.id === passkey.id)).toBe(true);

    const renameForbidden = await renamePasskeyRoute(
      makeJsonReq(
        `http://localhost:3000/api/auth/passkeys/${passkey.id}`,
        "PATCH",
        { name: "Hijacked" },
        { session: userBSession, csrf: userBCsrf }
      ),
      { params: Promise.resolve({ id: passkey.id }) }
    );
    expect(renameForbidden.status).toBe(404);

    const deleteForbidden = await deletePasskeyRoute(
      makeJsonReq(
        `http://localhost:3000/api/auth/passkeys/${passkey.id}`,
        "DELETE",
        undefined,
        { session: userBSession, csrf: userBCsrf }
      ),
      { params: Promise.resolve({ id: passkey.id }) }
    );
    expect(deleteForbidden.status).toBe(404);

    const deleteOk = await deletePasskeyRoute(
      makeJsonReq(
        `http://localhost:3000/api/auth/passkeys/${passkey.id}`,
        "DELETE",
        undefined,
        { session: userASession, csrf: userACsrf }
      ),
      { params: Promise.resolve({ id: passkey.id }) }
    );
    expect(deleteOk.status).toBe(200);
    const remaining = await db
      .select()
      .from(userPasskeys)
      .where(eq(userPasskeys.id, passkey.id));
    expect(remaining.length).toBe(0);
  });
});
