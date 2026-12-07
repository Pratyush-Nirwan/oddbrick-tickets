import crypto from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { personalAccessTokens, users, type ApiTokenScope } from "@/db/schema";
import type { AuthContext } from "@/lib/auth";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";

export const API_TOKEN_PREFIX = "ob_pat_";

export function hashApiToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim(), "utf8").digest("hex");
}

export async function listPersonalApiTokens(userId: string) {
  return db
    .select({
      id: personalAccessTokens.id,
      name: personalAccessTokens.name,
      tokenPrefix: personalAccessTokens.tokenPrefix,
      scopes: personalAccessTokens.scopes,
      lastUsedAt: personalAccessTokens.lastUsedAt,
      expiresAt: personalAccessTokens.expiresAt,
      createdAt: personalAccessTokens.createdAt,
    })
    .from(personalAccessTokens)
    .where(eq(personalAccessTokens.userId, userId))
    .orderBy(desc(personalAccessTokens.createdAt));
}

export async function createPersonalApiToken(input: {
  userId: string;
  name: string;
  scopes?: ApiTokenScope[];
  expiresInDays?: number | null;
}) {
  const name = input.name.trim();
  if (!name) throw new AppError("Token name is required", 400, "INVALID_NAME");

  const rawScopes: ApiTokenScope[] =
    Array.isArray(input.scopes) && input.scopes.length > 0
      ? Array.from(new Set(input.scopes.filter((s) => s === "read" || s === "write")))
      : ["read"];
  if (rawScopes.length === 0) rawScopes.push("read");

  const days =
    input.expiresInDays === null
      ? null
      : typeof input.expiresInDays === "number" && input.expiresInDays > 0
      ? Math.min(365, Math.floor(input.expiresInDays))
      : 90;

  const expiresAt = days ? new Date(Date.now() + days * 24 * 60 * 60 * 1000) : null;
  const rawToken = `${API_TOKEN_PREFIX}${crypto.randomBytes(24).toString("hex")}`;
  const tokenPrefix = rawToken.slice(0, 14);
  const tokenHash = hashApiToken(rawToken);

  const [created] = await db
    .insert(personalAccessTokens)
    .values({
      userId: input.userId,
      name: name.slice(0, 80),
      tokenPrefix,
      tokenHash,
      scopes: rawScopes,
      expiresAt,
    })
    .returning({
      id: personalAccessTokens.id,
      name: personalAccessTokens.name,
      tokenPrefix: personalAccessTokens.tokenPrefix,
      scopes: personalAccessTokens.scopes,
      expiresAt: personalAccessTokens.expiresAt,
      createdAt: personalAccessTokens.createdAt,
    });

  return { token: created, rawToken };
}

export async function revokePersonalApiToken(userId: string, tokenId: string) {
  const deleted = await db
    .delete(personalAccessTokens)
    .where(and(eq(personalAccessTokens.id, tokenId), eq(personalAccessTokens.userId, userId)))
    .returning({ id: personalAccessTokens.id, name: personalAccessTokens.name });

  if (deleted.length === 0) {
    throw new NotFoundError("API token not found");
  }
  return deleted[0];
}

export async function validatePersonalApiToken(
  rawToken: string,
  method: string
): Promise<AuthContext | null> {
  if (!rawToken.startsWith(API_TOKEN_PREFIX)) return null;

  const tokenHash = hashApiToken(rawToken);
  const rows = await db
    .select({
      token: personalAccessTokens,
      user: users,
    })
    .from(personalAccessTokens)
    .innerJoin(users, eq(users.id, personalAccessTokens.userId))
    .where(eq(personalAccessTokens.tokenHash, tokenHash))
    .limit(1);

  if (rows.length === 0) return null;
  const { token, user } = rows[0];

  if (user.isDeactivated) return null;
  if (token.expiresAt && new Date(token.expiresAt) <= new Date()) {
    return null;
  }

  const isMutation = ["POST", "PUT", "PATCH", "DELETE"].includes(method.toUpperCase());
  const scopes = token.scopes as unknown as string[];
  if (isMutation && !scopes.includes("write")) {
    throw new ForbiddenError("API token lacks write scope");
  }

  // Opportunistically update last_used_at
  void db
    .update(personalAccessTokens)
    .set({ lastUsedAt: new Date() })
    .where(eq(personalAccessTokens.id, token.id))
    .catch(() => undefined);

  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      mustChangePassword: user.mustChangePassword,
      isSetupAdmin: user.isSetupAdmin,
      createdAt: user.createdAt,
    },
    session: {
      id: `pat:${token.id}`,
      csrfToken: "",
      expiresAt: token.expiresAt ?? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    },
  };
}
