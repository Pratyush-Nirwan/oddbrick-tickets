import { describe, it, expect, vi, afterEach } from "vitest";
import { slugify } from "@/lib/slug";
import { PRIORITY_STYLES, type PriorityLevel } from "@/lib/priority";
import {
  SHORTCUT_DEFINITIONS,
  getDefaultShortcutMap,
  isMacBrowser,
  normalizeShortcutCombo,
  formatShortcut,
  eventToShortcutCombo,
  matchesShortcut,
  detectShortcutConflict,
  loadUserShortcuts,
  saveUserShortcuts,
  resetUserShortcuts,
} from "@/lib/shortcuts";
import { apiFetchJson } from "@/lib/api-client";
import { parseForgeUrl } from "@/lib/links";
import {
  AppError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
} from "@/lib/errors";
import {
  redactSecrets,
  recordServerError,
  getRecentServerErrors,
  generateDiagnosticsBundle,
} from "@/lib/diagnostics";

describe("Core Utility Modules", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("slug.ts", () => {
    it("normalizes whitespace, punctuation, case, and leading/trailing dashes", () => {
      expect(slugify("  Hello, World!  ")).toBe("hello-world");
      expect(slugify("Acme Corp — Engineering & QA")).toBe("acme-corp-engineering-qa");
      expect(slugify("---already--slugified---")).toBe("already-slugified");
      expect(slugify("   ")).toBe("");
      expect(slugify("🚀 Launch 2026!")).toBe("launch-2026");
    });
  });

  describe("priority.ts", () => {
    it("defines complete style metadata for every priority level", () => {
      const levels: PriorityLevel[] = ["urgent", "high", "medium", "low", "none"];
      for (const level of levels) {
        const style = PRIORITY_STYLES[level];
        expect(style).toBeDefined();
        expect(style.label.length).toBeGreaterThan(0);
        expect(style.badgeClass.length).toBeGreaterThan(0);
        expect(style.dot.length).toBeGreaterThan(0);
        expect(style.border.length).toBeGreaterThan(0);
      }
    });
  });

  describe("shortcuts.ts", () => {
    it("normalizes, formats, matches, and detects conflicts", () => {
      expect(normalizeShortcutCombo("Cmd + Shift + K")).toBe("mod+shift+k");
      expect(normalizeShortcutCombo("Ctrl+Alt+Space")).toBe("mod+alt+ ");
      expect(normalizeShortcutCombo("   ")).toBe("");

      expect(formatShortcut("mod+k", true)).toBe("⌘K");
      expect(formatShortcut("mod+k", false)).toBe("Ctrl+K");
      expect(formatShortcut("mod+alt+shift+ ", false)).toBe("Ctrl+Alt+Shift+Space");

      expect(
        eventToShortcutCombo({
          key: "?",
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          shiftKey: true,
        })
      ).toBe("?");
      expect(
        eventToShortcutCombo({
          key: "Control",
          metaKey: false,
          ctrlKey: true,
          altKey: false,
          shiftKey: false,
        })
      ).toBe("");

      expect(
        matchesShortcut(
          { key: "k", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false },
          "mod+k"
        )
      ).toBe(true);
      expect(
        matchesShortcut(
          { key: "?", metaKey: false, ctrlKey: false, altKey: false, shiftKey: true },
          "?"
        )
      ).toBe(true);

      const defaults = getDefaultShortcutMap();
      expect(Object.keys(defaults).length).toBe(SHORTCUT_DEFINITIONS.length);
      expect(detectShortcutConflict("newTicket", "ctrl+k", defaults)).toBe("openPalette");
      expect(detectShortcutConflict("newTicket", "n", defaults)).toBeNull();
    });

    it("handles SSR safely when window/navigator are undefined", () => {
      expect(isMacBrowser()).toBe(false);
      const defaults = getDefaultShortcutMap();
      expect(loadUserShortcuts("user-1")).toEqual(defaults);
      saveUserShortcuts("user-1", defaults);
      expect(resetUserShortcuts("user-1")).toEqual(defaults);
    });
  });

  describe("api-client.ts", () => {
    it("attaches CSRF and JSON headers on mutations and handles idle expiry + error messages", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ ok: true }),
      });
      vi.stubGlobal("fetch", fetchMock);

      const res = await apiFetchJson(
        "/api/tickets",
        { method: "POST", body: JSON.stringify({ title: "Test" }) },
        { csrfToken: "csrf-123" }
      );
      expect(res).toEqual({ ok: true });
      const [, init] = fetchMock.mock.calls[0];
      const headers = init.headers as Headers;
      expect(headers.get("x-csrf-token")).toBe("csrf-123");
      expect(headers.get("Content-Type")).toBe("application/json");

      const onIdleExpired = vi.fn();
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ code: "SESSION_IDLE_EXPIRED", message: "Idle timeout" }),
      });
      await expect(
        apiFetchJson("/api/workspace", { method: "GET" }, { csrfToken: "csrf-123", onIdleExpired })
      ).rejects.toThrow("Idle timeout");
      expect(onIdleExpired).toHaveBeenCalledTimes(1);

      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 502,
        json: async () => {
          throw new Error("not json");
        },
      });
      await expect(apiFetchJson("/api/health")).rejects.toThrow("Request failed (502)");
    });
  });

  describe("links.ts (parseForgeUrl)", () => {
    it("parses GitHub PR, issue, and commit URLs", () => {
      expect(parseForgeUrl("https://github.com/acme/web/pull/42")).toEqual({
        provider: "github",
        kind: "pr",
        ownerRepo: "acme/web",
        identifier: "42",
        externalRef: "acme/web#42",
      });
      expect(parseForgeUrl("https://github.com/acme/web/issues/7")).toEqual({
        provider: "github",
        kind: "issue",
        ownerRepo: "acme/web",
        identifier: "7",
        externalRef: "acme/web#7",
      });
      expect(parseForgeUrl("https://github.com/acme/web/commit/abcdef1234567890")).toEqual({
        provider: "github",
        kind: "commit",
        ownerRepo: "acme/web",
        identifier: "abcdef1234567890",
        externalRef: "acme/web@abcdef1",
      });
    });

    it("parses GitLab nested subgroup MR, issue, and commit URLs and rejects invalid URLs", () => {
      expect(
        parseForgeUrl("https://gitlab.com/org/sub/repo/-/merge_requests/19")
      ).toEqual({
        provider: "gitlab",
        kind: "mr",
        ownerRepo: "org/sub/repo",
        identifier: "19",
        externalRef: "org/sub/repo!19",
      });
      expect(parseForgeUrl("https://gitlab.example.com/team/app/issues/3")).toEqual({
        provider: "gitlab",
        kind: "issue",
        ownerRepo: "team/app",
        identifier: "3",
        externalRef: "team/app#3",
      });

      expect(() => parseForgeUrl("not-a-url")).toThrow(AppError);
      expect(() => parseForgeUrl("https://bitbucket.org/a/b/pull-requests/1")).toThrow(
        "Only GitHub and GitLab URLs are supported"
      );
      expect(() => parseForgeUrl("https://github.com/acme/web/wiki/Home")).toThrow();
    });
  });

  describe("errors.ts", () => {
    it("creates typed HTTP errors with status and code", () => {
      const u = new UnauthorizedError();
      expect(u.status).toBe(401);
      expect(u.code).toBe("UNAUTHORIZED");

      const f = new ForbiddenError("Nope");
      expect(f.status).toBe(403);
      expect(f.message).toBe("Nope");

      const n = new NotFoundError();
      expect(n.status).toBe(404);
      expect(n.code).toBe("NOT_FOUND");
    });
  });

  describe("diagnostics.ts", () => {
    it("redacts secrets, records recent errors newest-first, and builds a live diagnostics bundle", async () => {
      const redacted = redactSecrets(
        'postgres://postgres:supersecret@localhost:5432/db Authorization: Bearer abc.def.ghi token=tok123 {"passwordHash":"hashval"} minioadmin'
      );
      expect(redacted).not.toContain("supersecret");
      expect(redacted).not.toContain("abc.def.ghi");
      expect(redacted).not.toContain("tok123");
      expect(redacted).not.toContain("hashval");
      expect(redacted).not.toContain("minioadmin");

      recordServerError(
        new Error("DB error at postgres://user:topsecret@db/app"),
        "/api/test?token=mysecret"
      );
      const recent = getRecentServerErrors();
      expect(recent.length).toBeGreaterThan(0);
      expect(recent[0].message).not.toContain("topsecret");
      expect(recent[0].path).not.toContain("mysecret");

      const bundle = await generateDiagnosticsBundle();
      expect(bundle.database.status).toBe("healthy");
      expect(bundle.database.appliedMigrations).toBeGreaterThanOrEqual(24);
      expect(bundle.minio.status).toBe("healthy");
    });
  });
});
