"use client";

function b64uToUint8Array(base64url: string): Uint8Array {
  const padded = base64url.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  const base64 = padded + "=".repeat(padLen);
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToB64u(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function isPasskeySupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.credentials?.create) &&
    Boolean(navigator.credentials?.get)
  );
}

export async function registerPasskeyInBrowser(
  name: string,
  csrfToken: string
): Promise<{
  id: string;
  name: string;
  coseAlg: number;
  lastUsedAt: string | null;
  createdAt: string;
}> {
  if (!isPasskeySupported()) {
    throw new Error("Passkeys are not supported in this browser");
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (csrfToken) headers["x-csrf-token"] = csrfToken;

  const optRes = await fetch("/api/auth/passkeys/register/options", {
    method: "POST",
    headers,
    body: JSON.stringify({}),
  });
  const optData = await optRes.json();
  if (!optRes.ok) {
    throw new Error(optData.error || "Failed to start passkey registration");
  }

  const opts = optData.options;
  const publicKey: PublicKeyCredentialCreationOptions = {
    challenge: b64uToUint8Array(opts.challenge) as BufferSource,
    rp: opts.rp,
    user: {
      id: b64uToUint8Array(opts.user.id) as BufferSource,
      name: opts.user.name,
      displayName: opts.user.displayName,
    },
    pubKeyCredParams: opts.pubKeyCredParams,
    timeout: opts.timeout,
    attestation: opts.attestation,
    authenticatorSelection: opts.authenticatorSelection,
    excludeCredentials: (opts.excludeCredentials || []).map(
      (c: { id: string; type: PublicKeyCredentialType; transports?: AuthenticatorTransport[] }) => ({
        id: b64uToUint8Array(c.id) as BufferSource,
        type: c.type,
        transports: c.transports,
      })
    ),
  };

  const credential = (await navigator.credentials.create({
    publicKey,
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error("Passkey registration was cancelled");
  }

  const attResp = credential.response as AuthenticatorAttestationResponse;
  const transports =
    typeof attResp.getTransports === "function" ? attResp.getTransports() : [];

  const verifyRes = await fetch("/api/auth/passkeys/register/verify", {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: name.trim() || "Passkey",
      response: {
        clientDataJSON: uint8ArrayToB64u(attResp.clientDataJSON),
        attestationObject: uint8ArrayToB64u(attResp.attestationObject),
        transports,
      },
    }),
  });
  const verifyData = await verifyRes.json();
  if (!verifyRes.ok) {
    throw new Error(verifyData.error || "Passkey verification failed");
  }
  return verifyData.passkey;
}

export async function authenticatePasskeyInBrowser(email?: string) {
  if (!isPasskeySupported()) {
    throw new Error("Passkeys are not supported in this browser");
  }

  const optRes = await fetch("/api/auth/passkeys/login/options", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email?.trim() || undefined }),
  });
  const optData = await optRes.json();
  if (!optRes.ok) {
    throw new Error(optData.error || "Failed to initialize passkey sign-in");
  }

  const opts = optData.options;
  const publicKey: PublicKeyCredentialRequestOptions = {
    challenge: b64uToUint8Array(opts.challenge) as BufferSource,
    rpId: opts.rpId,
    timeout: opts.timeout,
    userVerification: opts.userVerification,
    allowCredentials: (opts.allowCredentials || []).map(
      (c: { id: string; type: PublicKeyCredentialType; transports?: AuthenticatorTransport[] }) => ({
        id: b64uToUint8Array(c.id) as BufferSource,
        type: c.type,
        transports: c.transports,
      })
    ),
  };

  const credential = (await navigator.credentials.get({
    publicKey,
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error("Passkey sign-in was cancelled");
  }

  const assertion = credential.response as AuthenticatorAssertionResponse;
  const verifyRes = await fetch("/api/auth/passkeys/login/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: credential.id,
      rawId: uint8ArrayToB64u(credential.rawId),
      response: {
        clientDataJSON: uint8ArrayToB64u(assertion.clientDataJSON),
        authenticatorData: uint8ArrayToB64u(assertion.authenticatorData),
        signature: uint8ArrayToB64u(assertion.signature),
      },
    }),
  });
  const verifyData = await verifyRes.json();
  if (!verifyRes.ok) {
    throw new Error(verifyData.error || "Passkey sign-in failed");
  }
  return verifyData;
}
