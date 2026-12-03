import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db, ensureMigrated } from "@/db";
import { userPasskeys } from "@/db/schema";
import { handleApiError, requireRequestAuth } from "@/lib/http";

export async function GET(req: NextRequest) {
  try {
    await ensureMigrated();
    const auth = await requireRequestAuth(req, { skipCsrf: true });

    const passkeys = await db
      .select({
        id: userPasskeys.id,
        name: userPasskeys.name,
        coseAlg: userPasskeys.coseAlg,
        transports: userPasskeys.transports,
        lastUsedAt: userPasskeys.lastUsedAt,
        createdAt: userPasskeys.createdAt,
      })
      .from(userPasskeys)
      .where(eq(userPasskeys.userId, auth.user.id))
      .orderBy(desc(userPasskeys.createdAt));

    return NextResponse.json({ passkeys });
  } catch (err) {
    return handleApiError(err);
  }
}
