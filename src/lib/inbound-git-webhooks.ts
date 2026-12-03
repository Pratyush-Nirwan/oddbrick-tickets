import crypto from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import {
  boards,
  columns,
  inboundGitWebhooks,
  ticketLinks,
  tickets,
} from "@/db/schema";
import { AppError, NotFoundError, UnauthorizedError } from "@/lib/errors";
import { parseForgeUrl } from "@/lib/links";
import { realtimeHub } from "@/lib/realtime";
import { decryptSetupToken, encryptSetupToken } from "@/lib/setup-token";
import { recordTicketActivity } from "@/lib/tickets";

export function verifyGithubSignature(
  rawBody: string,
  secret: string,
  signatureHeader: string | null
): boolean {
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const expectedHex = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const expected = Buffer.from(`sha256=${expectedHex}`, "utf8");
  const actual = Buffer.from(signatureHeader.trim(), "utf8");
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function verifyGitlabToken(secret: string, tokenHeader: string | null): boolean {
  if (!tokenHeader) return false;
  const expected = Buffer.from(secret, "utf8");
  const actual = Buffer.from(tokenHeader.trim(), "utf8");
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function extractTicketKeys(texts: Array<string | null | undefined>): string[] {
  const keys = new Set<string>();
  const re = /\b([A-Z][A-Z0-9]+-\d+)\b/g;
  for (const text of texts) {
    if (!text) continue;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      keys.add(match[1].toUpperCase());
    }
  }
  return Array.from(keys).slice(0, 25);
}

export async function createInboundGitWebhook(input: {
  orgId: string;
  boardId: string;
  provider: "github" | "gitlab";
  name: string;
  secret?: string;
  autoTransition?: boolean;
  reviewColumnId?: string | null;
  doneColumnId?: string | null;
  createdById: string;
}) {
  const name = input.name.trim();
  if (!name) throw new AppError("Webhook name is required", 400, "INVALID_NAME");

  const [board] = await db
    .select()
    .from(boards)
    .where(and(eq(boards.id, input.boardId), eq(boards.orgId, input.orgId)))
    .limit(1);
  if (!board) throw new NotFoundError("Board not found in organization");

  const rawSecret = input.secret?.trim() || crypto.randomBytes(24).toString("hex");
  const encrypted = encryptSetupToken(rawSecret);

  const [created] = await db
    .insert(inboundGitWebhooks)
    .values({
      orgId: input.orgId,
      boardId: input.boardId,
      provider: input.provider,
      name: name.slice(0, 120),
      secretCiphertext: encrypted.ciphertext,
      secretIv: encrypted.iv,
      secretAuthTag: encrypted.authTag,
      secretKeyVersion: encrypted.keyVersion,
      autoTransition: Boolean(input.autoTransition),
      reviewColumnId: input.reviewColumnId || null,
      doneColumnId: input.doneColumnId || null,
      enabled: true,
      createdById: input.createdById,
    })
    .returning();

  return {
    webhook: {
      id: created.id,
      orgId: created.orgId,
      boardId: created.boardId,
      provider: created.provider,
      name: created.name,
      autoTransition: created.autoTransition,
      reviewColumnId: created.reviewColumnId,
      doneColumnId: created.doneColumnId,
      enabled: created.enabled,
      createdAt: created.createdAt,
    },
    signingSecret: rawSecret,
  };
}

interface ExtractedLinkPayload {
  url: string;
  title: string;
  kind: "pr" | "mr" | "commit";
  keys: string[];
  transitionTo: "review" | "done" | null;
}

function parseInboundGitEvent(
  provider: "github" | "gitlab",
  eventHeader: string | null,
  body: Record<string, unknown>
): ExtractedLinkPayload[] {
  const results: ExtractedLinkPayload[] = [];

  if (provider === "github") {
    const pr = body.pull_request as Record<string, unknown> | undefined;
    if (pr && typeof pr.html_url === "string") {
      const action = String(body.action || "");
      const merged = Boolean(pr.merged);
      const title = String(pr.title || "");
      const prBody = String(pr.body || "");
      const keys = extractTicketKeys([title, prBody]);
      let transitionTo: "review" | "done" | null = null;
      if (action === "opened" || action === "reopened" || action === "ready_for_review") {
        transitionTo = "review";
      } else if (action === "closed" && merged) {
        transitionTo = "done";
      }
      if (keys.length > 0) {
        results.push({ url: pr.html_url, title, kind: "pr", keys, transitionTo });
      }
    }

    const commits = Array.isArray(body.commits) ? body.commits : [];
    for (const c of commits) {
      if (!c || typeof c !== "object") continue;
      const commit = c as Record<string, unknown>;
      const url = typeof commit.url === "string" ? commit.url : "";
      const message = typeof commit.message === "string" ? commit.message : "";
      const keys = extractTicketKeys([message]);
      if (url && keys.length > 0) {
        results.push({
          url,
          title: message.split("\n")[0]?.slice(0, 140) || "Commit",
          kind: "commit",
          keys,
          transitionTo: null,
        });
      }
    }
  } else {
    const objectKind = String(body.object_kind || eventHeader || "").toLowerCase();
    const attrs = body.object_attributes as Record<string, unknown> | undefined;
    if ((objectKind === "merge_request" || attrs) && attrs && typeof attrs.url === "string") {
      const action = String(attrs.action || "");
      const state = String(attrs.state || "");
      const title = String(attrs.title || "");
      const desc = String(attrs.description || "");
      const keys = extractTicketKeys([title, desc]);
      let transitionTo: "review" | "done" | null = null;
      if (action === "open" || action === "reopen") {
        transitionTo = "review";
      } else if (action === "merge" || state === "merged") {
        transitionTo = "done";
      }
      if (keys.length > 0) {
        results.push({ url: attrs.url, title, kind: "mr", keys, transitionTo });
      }
    }

    const commits = Array.isArray(body.commits) ? body.commits : [];
    for (const c of commits) {
      if (!c || typeof c !== "object") continue;
      const commit = c as Record<string, unknown>;
      const url = typeof commit.url === "string" ? commit.url : "";
      const message = typeof commit.message === "string" ? commit.message : "";
      const keys = extractTicketKeys([message]);
      if (url && keys.length > 0) {
        results.push({
          url,
          title: message.split("\n")[0]?.slice(0, 140) || "Commit",
          kind: "commit",
          keys,
          transitionTo: null,
        });
      }
    }
  }

  return results;
}

export async function processInboundGitWebhook(params: {
  webhookId: string;
  provider: "github" | "gitlab";
  rawBody: string;
  signatureHeader: string | null;
  gitlabTokenHeader: string | null;
  eventHeader: string | null;
}) {
  const [hook] = await db
    .select()
    .from(inboundGitWebhooks)
    .where(
      and(
        eq(inboundGitWebhooks.id, params.webhookId),
        eq(inboundGitWebhooks.provider, params.provider),
        eq(inboundGitWebhooks.enabled, true)
      )
    )
    .limit(1);

  if (!hook) {
    throw new NotFoundError("Inbound webhook not found or disabled");
  }

  const secret = decryptSetupToken({
    ciphertext: hook.secretCiphertext,
    iv: hook.secretIv,
    authTag: hook.secretAuthTag,
  });

  const valid =
    params.provider === "github"
      ? verifyGithubSignature(params.rawBody, secret, params.signatureHeader)
      : verifyGitlabToken(secret, params.gitlabTokenHeader);

  if (!valid) {
    throw new UnauthorizedError("Invalid webhook signature");
  }

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(params.rawBody) as Record<string, unknown>;
  } catch {
    throw new AppError("Invalid JSON payload", 400, "INVALID_JSON");
  }

  const events = parseInboundGitEvent(params.provider, params.eventHeader, body);
  let linkedCount = 0;
  let transitionedCount = 0;

  for (const item of events) {
    if (item.keys.length === 0) continue;

    let parsedUrl: ReturnType<typeof parseForgeUrl>;
    try {
      parsedUrl = parseForgeUrl(item.url);
    } catch {
      continue;
    }

    const matchingTickets = await db
      .select()
      .from(tickets)
      .where(
        and(
          eq(tickets.orgId, hook.orgId),
          inArray(tickets.key, item.keys),
          isNull(tickets.archivedAt)
        )
      );

    for (const ticket of matchingTickets) {
      const existingLinks = await db
        .select({ id: ticketLinks.id })
        .from(ticketLinks)
        .where(and(eq(ticketLinks.ticketId, ticket.id), eq(ticketLinks.url, item.url)))
        .limit(1);

      if (existingLinks.length === 0) {
        await db.insert(ticketLinks).values({
          ticketId: ticket.id,
          provider: parsedUrl.provider,
          kind: parsedUrl.kind,
          url: item.url,
          externalRef: parsedUrl.externalRef,
          title: item.title || parsedUrl.externalRef,
          status: item.transitionTo === "done" ? "merged" : "open",
          createdById: hook.createdById || ticket.reporterId || ticket.assigneeId || "",
        });
        await recordTicketActivity({
          ticketId: ticket.id,
          actorId: hook.createdById,
          action: "ticket.link_added",
          details: {
            provider: parsedUrl.provider,
            url: item.url,
            externalRef: parsedUrl.externalRef,
            source: "system",
          },
        });
        linkedCount++;
      }

      if (hook.autoTransition && ticket.boardId === hook.boardId && item.transitionTo) {
        const targetColId =
          item.transitionTo === "done" ? hook.doneColumnId : hook.reviewColumnId;
        if (targetColId && targetColId !== ticket.columnId) {
          const [sourceCol] = await db
            .select({ name: columns.name })
            .from(columns)
            .where(eq(columns.id, ticket.columnId))
            .limit(1);
          const [targetCol] = await db
            .select({ id: columns.id, name: columns.name })
            .from(columns)
            .where(and(eq(columns.id, targetColId), eq(columns.boardId, hook.boardId)))
            .limit(1);

          if (targetCol) {
            await db
              .update(tickets)
              .set({ columnId: targetCol.id, updatedAt: new Date() })
              .where(eq(tickets.id, ticket.id));

            await recordTicketActivity({
              ticketId: ticket.id,
              actorId: hook.createdById,
              action: "ticket.moved",
              details: {
                fromColumnId: ticket.columnId,
                toColumnId: targetCol.id,
                fromColumnName: sourceCol?.name || "",
                toColumnName: targetCol.name,
                source: "system",
              },
            });

            void realtimeHub
              .publish({
                type: "ticket.moved",
                orgId: ticket.orgId,
                teamId: ticket.teamId,
                boardId: ticket.boardId,
                ticketId: ticket.id,
                actorId: hook.createdById ?? undefined,
                payload: { toColumnId: targetCol.id },
              })
              .catch(() => undefined);

            transitionedCount++;
          }
        }
      }
    }
  }

  return { ok: true, linkedCount, transitionedCount };
}
