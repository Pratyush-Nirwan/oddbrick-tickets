"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Bell, Copy, KeyRound, Keyboard, Moon, RotateCcw, Sun, Trash2, X } from "lucide-react";
import { Presence, Scale } from "@/components/ui/motion";
import { Skeleton, SkeletonRegion, Surface } from "@/components/ui/skeleton";
import { apiFetchJson } from "@/lib/api-client";
import { isPasskeySupported, registerPasskeyInBrowser } from "@/lib/webauthn-client";
import { buildDate, displayVersion } from "@/lib/version";
import {
  getReduceMotionPreference,
  setReduceMotionPreference,
} from "@/lib/motion";
import {
  SHORTCUT_DEFINITIONS,
  detectShortcutConflict,
  eventToShortcutCombo,
  formatShortcut,
  type ShortcutActionId,
  type ShortcutMap,
} from "@/lib/shortcuts";

interface UserSettingsModalProps {
  open: boolean;
  onClose: () => void;
  user: { id: string; name: string; email: string };
  darkMode: boolean;
  onToggleTheme: () => void;
  shortcuts: ShortcutMap;
  onUpdateShortcut: (actionId: ShortcutActionId, combo: string) => void;
  onResetShortcuts: () => void;
}

export function UserSettingsModal({
  open,
  onClose,
  user,
  darkMode,
  onToggleTheme,
  shortcuts,
  onUpdateShortcut,
  onResetShortcuts,
}: UserSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<"general" | "notifications" | "security" | "tokens">("general");
  const [apiTokens, setApiTokens] = useState<Array<{
    id: string;
    name: string;
    tokenPrefix: string;
    scopes: string[];
    lastUsedAt: string | null;
    expiresAt: string | null;
    createdAt: string;
  }>>([]);
  const [tokensLoading, setTokensLoading] = useState(false);
  const [tokensLoaded, setTokensLoaded] = useState(false);
  const [tokensError, setTokensError] = useState<string | null>(null);
  const [newTokenName, setNewTokenName] = useState("");
  const [newTokenScope, setNewTokenScope] = useState<"read" | "write">("read");
  const [newTokenDays, setNewTokenDays] = useState<number | null>(90);
  const [revealedRawToken, setRevealedRawToken] = useState<string | null>(null);
  const [tokenBusy, setTokenBusy] = useState(false);
  const [passkeys, setPasskeys] = useState<Array<{
    id: string;
    name: string;
    coseAlg: number;
    lastUsedAt: string | null;
    createdAt: string;
  }>>([]);
  const [passkeysLoading, setPasskeysLoading] = useState(false);
  const [passkeysLoaded, setPasskeysLoaded] = useState(false);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const [newPasskeyName, setNewPasskeyName] = useState("");
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);
  const [reduceMotionPref, setReduceMotionPref] = useState<boolean>(() =>
    getReduceMotionPreference()
  );
  const [notifPrefs, setNotifPrefs] = useState<{
    inAppMentions: boolean;
    inAppAssignments: boolean;
    inAppWatched: boolean;
    emailMentions: "off" | "immediate" | "digest";
    emailAssignments: "off" | "immediate" | "digest";
    emailWatched: "off" | "digest";
    digestFrequency: "daily" | "weekly";
    digestHour: number;
    digestDay: number;
    autoWatchCreator: boolean;
    autoWatchAssignee: boolean;
    autoWatchCommenter: boolean;
    autoWatchMentioned: boolean;
    presenceEnabled: boolean;
  } | null>(null);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [defaultTimezone, setDefaultTimezone] = useState("UTC");
  const [notifSaving, setNotifSaving] = useState(false);
  const [notifMsg, setNotifMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !recordingId) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, recordingId, onClose]);

  const loadPasskeys = useCallback(() => {
    setPasskeysLoading(true);
    setPasskeyError(null);
    apiFetchJson("/api/auth/passkeys")
      .then((d: { passkeys?: typeof passkeys }) => {
        setPasskeys(Array.isArray(d.passkeys) ? d.passkeys : []);
        setPasskeysLoaded(true);
      })
      .catch((err) => {
        setPasskeyError(err instanceof Error ? err.message : "Failed to load passkeys");
      })
      .finally(() => setPasskeysLoading(false));
  }, []);

  const loadApiTokens = useCallback(() => {
    setTokensLoading(true);
    setTokensError(null);
    apiFetchJson("/api/auth/tokens")
      .then((d: { tokens?: typeof apiTokens }) => {
        setApiTokens(Array.isArray(d.tokens) ? d.tokens : []);
        setTokensLoaded(true);
      })
      .catch((err) => {
        setTokensError(err instanceof Error ? err.message : "Failed to load API tokens");
      })
      .finally(() => setTokensLoading(false));
  }, []);

  useEffect(() => {
    if (open) {
      setReduceMotionPref(getReduceMotionPreference());
      loadPasskeys();
      loadApiTokens();
      apiFetchJson("/api/account/notifications")
        .then((d: {
          preferences?: typeof notifPrefs;
          smtpConfigured?: boolean;
          defaultTimezone?: string;
        }) => {
          if (d.preferences) setNotifPrefs(d.preferences);
          setSmtpConfigured(Boolean(d.smtpConfigured));
          if (d.defaultTimezone) setDefaultTimezone(d.defaultTimezone);
        })
        .catch(() => undefined);
    }
  }, [open, loadPasskeys, loadApiTokens]);

  const getCookieCsrf = () => {
    if (typeof document === "undefined") return "";
    const match = document.cookie.match(/(?:^|;\s*)oddbrick_csrf=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : "";
  };

  const handleCreateApiToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTokenName.trim()) return;
    setTokensError(null);
    setTokenBusy(true);
    try {
      const scopes = newTokenScope === "write" ? ["read", "write"] : ["read"];
      const res = (await apiFetchJson(
        "/api/auth/tokens",
        {
          method: "POST",
          body: JSON.stringify({
            name: newTokenName.trim(),
            scopes,
            expiresInDays: newTokenDays,
          }),
        },
        { csrfToken: getCookieCsrf() || undefined }
      )) as { token: (typeof apiTokens)[number]; rawToken: string };
      setApiTokens((prev) => [res.token, ...prev]);
      setRevealedRawToken(res.rawToken);
      setNewTokenName("");
    } catch (err) {
      setTokensError(err instanceof Error ? err.message : "Failed to create API token");
    } finally {
      setTokenBusy(false);
    }
  };

  const handleRevokeApiToken = async (id: string) => {
    setTokensError(null);
    setTokenBusy(true);
    try {
      await apiFetchJson(
        `/api/auth/tokens/${id}`,
        { method: "DELETE" },
        { csrfToken: getCookieCsrf() || undefined }
      );
      setApiTokens((prev) => prev.filter((t) => t.id !== id));
    } catch (err) {
      setTokensError(err instanceof Error ? err.message : "Failed to revoke API token");
    } finally {
      setTokenBusy(false);
    }
  };

  const handleAddPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasskeyError(null);
    setPasskeyBusy(true);
    try {
      const created = await registerPasskeyInBrowser(
        newPasskeyName || "Passkey",
        getCookieCsrf()
      );
      setPasskeys((prev) => [created, ...prev]);
      setNewPasskeyName("");
    } catch (err) {
      setPasskeyError(err instanceof Error ? err.message : "Failed to register passkey");
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleDeletePasskey = async (id: string) => {
    setPasskeyError(null);
    setPasskeyBusy(true);
    try {
      await apiFetchJson(
        `/api/auth/passkeys/${id}`,
        { method: "DELETE" },
        { csrfToken: getCookieCsrf() || undefined }
      );
      setPasskeys((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      setPasskeyError(err instanceof Error ? err.message : "Failed to remove passkey");
    } finally {
      setPasskeyBusy(false);
    }
  };

  const updateNotifPref = async (patch: Record<string, unknown>) => {
    if (!notifPrefs) return;
    const optimistic = { ...notifPrefs, ...patch };
    setNotifPrefs(optimistic);
    setNotifSaving(true);
    setNotifMsg(null);
    try {
      const match =
        typeof document !== "undefined"
          ? document.cookie.match(/(?:^|;\s*)oddbrick_csrf=([^;]+)/)
          : null;
      const csrfToken = match ? decodeURIComponent(match[1]) : undefined;
      const res = (await apiFetchJson(
        "/api/account/notifications",
        { method: "PUT", body: JSON.stringify(patch) },
        { csrfToken }
      )) as { preferences?: typeof notifPrefs };
      if (res.preferences) setNotifPrefs(res.preferences);
      setNotifMsg("Saved");
    } catch {
      setNotifMsg("Failed to save");
    } finally {
      setNotifSaving(false);
    }
  };

  const handleToggleReduceMotion = () => {
    const next = !reduceMotionPref;
    setReduceMotionPref(next);
    setReduceMotionPreference(next);
  };

  return (
    <Presence show={open} duration="base">
      {(phase) => (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 transition-opacity"
          style={{ opacity: phase === "entered" ? 1 : 0 }}
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <Scale show={phase === "entered"} duration="base" className="w-full max-w-lg">
            <div
              role="dialog"
              aria-modal="true"
              aria-label="User Preferences & Keyboard Shortcuts"
              data-testid="user-settings-modal"
              className="w-full rounded-xl border border-[var(--ob-border)] bg-[var(--ob-surface)] p-5 shadow-[var(--ob-shadow)]"
            >
        <div className="mb-4 flex items-center justify-between border-b border-[var(--ob-border)] pb-3">
          <div className="flex items-center gap-2">
            {activeTab === "notifications" ? (
              <Bell className="h-4 w-4 text-[var(--ob-accent)]" />
            ) : (
              <Keyboard className="h-4 w-4 text-[var(--ob-accent)]" />
            )}
            <h2 className="text-sm font-semibold text-[var(--ob-ink)]">
              Account Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preferences"
            className="rounded p-1 text-[var(--ob-ink-muted)] hover:bg-[var(--ob-surface-hover)] hover:text-[var(--ob-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div role="tablist" aria-label="Account settings sections" className="mb-4 flex gap-1 border-b border-[var(--ob-border)] pb-2">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "general"}
            onClick={() => setActiveTab("general")}
            className={`rounded px-3 py-1.5 text-xs font-medium transition ${
              activeTab === "general"
                ? "bg-[var(--ob-accent)] text-white"
                : "text-[var(--ob-ink-secondary)] hover:bg-[var(--ob-surface-hover)]"
            }`}
          >
            Preferences & Shortcuts
          </button>
          <button
            type="button"
            role="tab"
            data-testid="account-notifications-tab"
            aria-selected={activeTab === "notifications"}
            onClick={() => setActiveTab("notifications")}
            className={`rounded px-3 py-1.5 text-xs font-medium transition ${
              activeTab === "notifications"
                ? "bg-[var(--ob-accent)] text-white"
                : "text-[var(--ob-ink-secondary)] hover:bg-[var(--ob-surface-hover)]"
            }`}
          >
            Notifications
          </button>
          <button
            type="button"
            role="tab"
            data-testid="account-security-tab"
            aria-selected={activeTab === "security"}
            onClick={() => setActiveTab("security")}
            className={`rounded px-3 py-1.5 text-xs font-medium transition ${
              activeTab === "security"
                ? "bg-[var(--ob-accent)] text-white"
                : "text-[var(--ob-ink-secondary)] hover:bg-[var(--ob-surface-hover)]"
            }`}
          >
            Security & Passkeys
          </button>
          <button
            type="button"
            role="tab"
            data-testid="account-tokens-tab"
            aria-selected={activeTab === "tokens"}
            onClick={() => setActiveTab("tokens")}
            className={`rounded px-3 py-1.5 text-xs font-medium transition ${
              activeTab === "tokens"
                ? "bg-[var(--ob-accent)] text-white"
                : "text-[var(--ob-ink-secondary)] hover:bg-[var(--ob-surface-hover)]"
            }`}
          >
            API Tokens
          </button>
        </div>

        {activeTab === "notifications" ? (
          <Surface variant="dialog" className="max-h-[65vh] space-y-4 overflow-y-auto pr-1 text-xs" data-testid="account-notifications-panel">
            <SkeletonRegion
              isLoading={!notifPrefs}
              hasData={Boolean(notifPrefs)}
              loadingLabel="Loading notification preferences"
              readyLabel="Notification preferences loaded"
              skeleton={
                <div className="space-y-4" aria-hidden="true">
                  <Skeleton className="h-3 w-36" />
                  <Surface variant="card" className="divide-y divide-[var(--ob-border)] rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)]">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="flex items-center justify-between gap-2 px-3 py-2.5">
                        <Skeleton className="h-3.5 w-28" />
                        <div className="flex items-center gap-2">
                          <Skeleton className="h-5 w-16" />
                          <Skeleton className="h-6 w-24" />
                        </div>
                      </div>
                    ))}
                  </Surface>
                  <Skeleton className="h-3 w-32" />
                  <Surface variant="card" className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)] p-3 space-y-2.5">
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="flex items-center justify-between">
                        <Skeleton className="h-3 w-44" />
                        <Skeleton className="h-4 w-4 rounded" />
                      </div>
                    ))}
                  </Surface>
                </div>
              }
            >
              {notifPrefs && (
              <>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ob-ink-muted)]">
                      Notification Channels
                    </span>
                    {notifMsg && (
                      <span className="text-[11px] text-[var(--ob-ink-muted)]">
                        {notifSaving ? "Saving..." : notifMsg}
                      </span>
                    )}
                  </div>

                  <div className="divide-y divide-[var(--ob-border)] rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)]">
                    {(
                      [
                        {
                          label: "@Mentions",
                          inAppKey: "inAppMentions" as const,
                          emailKey: "emailMentions" as const,
                          allowImmediate: true,
                        },
                        {
                          label: "Assignments",
                          inAppKey: "inAppAssignments" as const,
                          emailKey: "emailAssignments" as const,
                          allowImmediate: true,
                        },
                        {
                          label: "Watched updates",
                          inAppKey: "inAppWatched" as const,
                          emailKey: "emailWatched" as const,
                          allowImmediate: false,
                        },
                      ]
                    ).map((row) => (
                      <div key={row.label} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                        <span className="font-medium text-[var(--ob-ink)]">{row.label}</span>
                        <div className="flex items-center gap-3">
                          <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ob-ink-secondary)]">
                            <input
                              type="checkbox"
                              checked={notifPrefs[row.inAppKey]}
                              onChange={(e) =>
                                updateNotifPref({ [row.inAppKey]: e.target.checked })
                              }
                            />
                            <span>In-app</span>
                          </label>
                          {smtpConfigured && (
                            <select
                              aria-label={`${row.label} email preference`}
                              value={notifPrefs[row.emailKey]}
                              onChange={(e) =>
                                updateNotifPref({ [row.emailKey]: e.target.value })
                              }
                              className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2 py-1 text-[11px]"
                            >
                              <option value="off">Email: Off</option>
                              {row.allowImmediate && (
                                <option value="immediate">Email: Immediate</option>
                              )}
                              <option value="digest">Email: Digest</option>
                            </select>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {!smtpConfigured ? (
                    <p
                      data-testid="email-disabled-note"
                      className="rounded border border-[var(--ob-border)] bg-[var(--ob-bg)] px-3 py-2 text-[11px] text-[var(--ob-ink-muted)]"
                    >
                      Email notifications are disabled because SMTP is not configured by your administrator.
                    </p>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)] px-3 py-2.5">
                      <span className="text-[11px] font-medium text-[var(--ob-ink)]">Digest schedule ({defaultTimezone}):</span>
                      <select
                        aria-label="Digest frequency"
                        value={notifPrefs.digestFrequency}
                        onChange={(e) => updateNotifPref({ digestFrequency: e.target.value })}
                        className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2 py-1 text-[11px]"
                      >
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                      </select>
                      {notifPrefs.digestFrequency === "weekly" && (
                        <select
                          aria-label="Digest day of week"
                          value={notifPrefs.digestDay}
                          onChange={(e) => updateNotifPref({ digestDay: Number(e.target.value) })}
                          className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2 py-1 text-[11px]"
                        >
                          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d, idx) => (
                            <option key={d} value={idx}>{d}</option>
                          ))}
                        </select>
                      )}
                      <select
                        aria-label="Digest hour"
                        value={notifPrefs.digestHour}
                        onChange={(e) => updateNotifPref({ digestHour: Number(e.target.value) })}
                        className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2 py-1 text-[11px]"
                      >
                        {Array.from({ length: 24 }, (_, h) => (
                          <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ob-ink-muted)]">
                    Auto-watch rules
                  </span>
                  <div className="divide-y divide-[var(--ob-border)] rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)]">
                    {(
                      [
                        ["autoWatchCreator", "When I create a ticket"],
                        ["autoWatchAssignee", "When I am assigned to a ticket"],
                        ["autoWatchCommenter", "When I comment on a ticket"],
                        ["autoWatchMentioned", "When I am @mentioned"],
                        ["presenceEnabled", "Show when I'm viewing or typing on a ticket"],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="flex items-center justify-between px-3 py-2 cursor-pointer">
                        <span className="text-[var(--ob-ink)]">{label}</span>
                        <input
                          type="checkbox"
                          checked={notifPrefs[key]}
                          onChange={(e) => updateNotifPref({ [key]: e.target.checked })}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              </>
              )}
            </SkeletonRegion>
          </Surface>
        ) : activeTab === "security" ? (
          <Surface variant="dialog" className="max-h-[65vh] space-y-4 overflow-y-auto pr-1 text-xs" data-testid="account-security-panel">
            <div className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)] p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[var(--ob-ink)]">Passkeys (WebAuthn)</div>
                  <div className="text-[11px] text-[var(--ob-ink-muted)]">
                    Sign in with Touch ID, Face ID, Windows Hello, or a hardware security key.
                  </div>
                </div>
                <KeyRound className="h-4 w-4 shrink-0 text-[var(--ob-ink-muted)]" />
              </div>

              {passkeyError && (
                <div className="rounded border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-600 dark:text-red-400">
                  {passkeyError}
                </div>
              )}

              {isPasskeySupported() ? (
                <form onSubmit={handleAddPasskey} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newPasskeyName}
                    onChange={(e) => setNewPasskeyName(e.target.value)}
                    placeholder="Passkey label (e.g. Work Laptop)"
                    className="flex-1 rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2.5 py-1.5 text-xs text-[var(--ob-ink)]"
                  />
                  <button
                    type="submit"
                    disabled={passkeyBusy}
                    data-testid="add-passkey-btn"
                    className="rounded bg-[var(--ob-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--ob-accent-hover)] disabled:opacity-50"
                  >
                    {passkeyBusy ? "Working..." : "Add Passkey"}
                  </button>
                </form>
              ) : (
                <div className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2.5 py-2 text-[11px] text-[var(--ob-ink-muted)]">
                  This browser context does not support WebAuthn passkeys.
                </div>
              )}
            </div>

            {passkeyError && (
              <div className="rounded border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-600 dark:text-red-400 flex items-center justify-between gap-2">
                <span>{passkeyError}</span>
                <button
                  type="button"
                  onClick={loadPasskeys}
                  className="rounded border border-red-500/40 px-1.5 py-0.5 text-[10px] font-medium hover:bg-red-500/10"
                >
                  Retry
                </button>
              </div>
            )}

            <SkeletonRegion
              isLoading={passkeysLoading && !passkeysLoaded}
              hasData={passkeysLoaded || Boolean(passkeyError)}
              skeleton={
                <Surface variant="card" className="divide-y divide-[var(--ob-border)] rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)]" aria-hidden="true">
                  {[0, 1].map((i) => (
                    <div key={i} className="flex items-center justify-between px-3 py-2.5">
                      <div className="space-y-1">
                        <Skeleton className="h-3.5 w-28" />
                        <Skeleton className="h-2.5 w-36" />
                      </div>
                      <Skeleton className="h-6 w-14" />
                    </div>
                  ))}
                </Surface>
              }
            >
              {passkeys.length === 0 ? (
                <div className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)] p-6 text-center text-[var(--ob-ink-muted)]">
                  No passkeys registered yet. Add one above for passwordless sign-in.
                </div>
              ) : (
                <div className="divide-y divide-[var(--ob-border)] rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)]">
                  {passkeys.map((pk) => (
                    <div key={pk.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--ob-ink)] truncate">{pk.name}</div>
                        <div className="font-mono text-[10px] text-[var(--ob-ink-muted)]">
                          Added {new Date(pk.createdAt).toISOString().slice(0, 10)}
                          {pk.lastUsedAt
                            ? ` · Last used ${new Date(pk.lastUsedAt).toISOString().slice(0, 10)}`
                            : " · Never used"}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={passkeyBusy}
                        onClick={() => handleDeletePasskey(pk.id)}
                        aria-label={`Remove ${pk.name}`}
                        className="rounded p-1.5 text-[var(--ob-ink-muted)] hover:bg-red-500/10 hover:text-red-600 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </SkeletonRegion>
          </Surface>
        ) : activeTab === "tokens" ? (
          <Surface variant="dialog" className="max-h-[65vh] space-y-4 overflow-y-auto pr-1 text-xs" data-testid="account-tokens-panel">
            <form onSubmit={handleCreateApiToken} className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)] p-3 space-y-2.5">
              <div className="font-semibold text-[var(--ob-ink)]">Create Personal API Token</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  value={newTokenName}
                  onChange={(e) => setNewTokenName(e.target.value)}
                  placeholder="Token name (e.g. CI Script)"
                  className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2.5 py-1.5 text-xs text-[var(--ob-ink)]"
                />
                <select
                  value={newTokenScope}
                  onChange={(e) => setNewTokenScope(e.target.value === "write" ? "write" : "read")}
                  aria-label="Token scope"
                  className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2 py-1.5 text-xs text-[var(--ob-ink)]"
                >
                  <option value="read">Read-only</option>
                  <option value="write">Read & Write</option>
                </select>
                <select
                  value={newTokenDays === null ? "never" : String(newTokenDays)}
                  onChange={(e) =>
                    setNewTokenDays(e.target.value === "never" ? null : Number(e.target.value))
                  }
                  aria-label="Token expiration"
                  className="rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2 py-1.5 text-xs text-[var(--ob-ink)]"
                >
                  <option value="30">30 days</option>
                  <option value="90">90 days</option>
                  <option value="365">1 year</option>
                  <option value="never">No expiration</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={tokenBusy || !newTokenName.trim()}
                className="rounded bg-[var(--ob-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--ob-accent-hover)] disabled:opacity-50"
              >
                {tokenBusy ? "Working..." : "Generate Token"}
              </button>
            </form>

            {revealedRawToken && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-1.5 text-[11px]">
                <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                  Copy your personal access token now (shown once):
                </div>
                <div className="flex items-center gap-2 font-mono break-all text-[var(--ob-ink)]">
                  <span className="flex-1">{revealedRawToken}</span>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard.writeText(revealedRawToken)}
                    aria-label="Copy API token"
                    className="rounded p-1 hover:bg-black/10"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {tokensError && (
              <div className="rounded border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-600 dark:text-red-400 flex items-center justify-between gap-2">
                <span>{tokensError}</span>
                <button
                  type="button"
                  onClick={loadApiTokens}
                  className="rounded border border-red-500/40 px-1.5 py-0.5 text-[10px] font-medium"
                >
                  Retry
                </button>
              </div>
            )}

            <SkeletonRegion
              isLoading={tokensLoading && !tokensLoaded}
              hasData={tokensLoaded || Boolean(tokensError)}
              skeleton={
                <Surface variant="card" className="divide-y divide-[var(--ob-border)] rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)]" aria-hidden="true">
                  {[0, 1].map((i) => (
                    <div key={i} className="flex items-center justify-between px-3 py-2.5">
                      <Skeleton className="h-3.5 w-36" />
                      <Skeleton className="h-5 w-14" />
                    </div>
                  ))}
                </Surface>
              }
            >
              {apiTokens.length === 0 ? (
                <div className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)] p-6 text-center text-[var(--ob-ink-muted)]">
                  No personal API tokens created yet.
                </div>
              ) : (
                <div className="divide-y divide-[var(--ob-border)] rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)]">
                  {apiTokens.map((tok) => (
                    <div key={tok.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--ob-ink)] truncate">
                          {tok.name}{" "}
                          <span className="font-mono text-[10px] text-[var(--ob-ink-muted)]">
                            ({tok.tokenPrefix}…)
                          </span>
                        </div>
                        <div className="font-mono text-[10px] text-[var(--ob-ink-muted)]">
                          Scopes: {tok.scopes.join(", ")}
                          {tok.expiresAt
                            ? ` · Expires ${new Date(tok.expiresAt).toISOString().slice(0, 10)}`
                            : " · Never expires"}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={tokenBusy}
                        onClick={() => handleRevokeApiToken(tok.id)}
                        aria-label={`Revoke ${tok.name}`}
                        className="rounded p-1.5 text-[var(--ob-ink-muted)] hover:bg-red-500/10 hover:text-red-600 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </SkeletonRegion>
          </Surface>
        ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)] px-3 py-2.5">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--ob-ink)] truncate">
                {user.name}
              </div>
              <div className="font-mono text-[11px] text-[var(--ob-ink-muted)] truncate">
                {user.email}
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
              className="flex items-center gap-1.5 rounded border border-[var(--ob-border)] bg-[var(--ob-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ob-ink)] hover:bg-[var(--ob-surface-hover)]"
            >
              {darkMode ? (
                <>
                  <Sun className="h-3.5 w-3.5" />
                  <span>Light</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5" />
                  <span>Dark</span>
                </>
              )}
            </button>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)] px-3 py-2.5">
            <div className="min-w-0 pr-3">
              <div className="text-xs font-semibold text-[var(--ob-ink)]">
                Reduce motion
              </div>
              <div className="text-[11px] text-[var(--ob-ink-muted)]">
                Disable sliding, scaling, and shimmer animations across Tickets by Oddbrick.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={reduceMotionPref}
              aria-label="Reduce motion"
              data-testid="reduce-motion-toggle"
              onClick={handleToggleReduceMotion}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                reduceMotionPref
                  ? "border-[var(--ob-accent)] bg-[var(--ob-accent)]"
                  : "border-[var(--ob-border)] bg-[var(--ob-surface-muted)]"
              }`}
            >
              <span
                className="pointer-events-none inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform"
                style={{
                  transform: reduceMotionPref ? "translateX(17px)" : "translateX(2px)",
                }}
              />
            </button>
          </div>

          {conflictMsg && (
            <div
              role="alert"
              className="rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500"
            >
              {conflictMsg}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ob-ink-muted)]">
                Global Shortcuts (click to rebind)
              </span>
              <button
                type="button"
                data-testid="reset-shortcuts-btn"
                onClick={() => {
                  setConflictMsg(null);
                  setRecordingId(null);
                  onResetShortcuts();
                }}
                className="flex items-center gap-1 text-[11px] text-[var(--ob-ink-secondary)] hover:text-[var(--ob-ink)]"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset defaults</span>
              </button>
            </div>

            <div className="divide-y divide-[var(--ob-border)] rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)]">
              {SHORTCUT_DEFINITIONS.map((def) => {
                const isRecording = recordingId === def.id;
                const currentCombo = shortcuts[def.id];
                return (
                  <div
                    key={def.id}
                    className="flex items-center justify-between gap-3 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--ob-ink)]">
                        {def.label}
                      </div>
                      <div className="text-[11px] text-[var(--ob-ink-muted)]">
                        {def.description}
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid={`shortcut-rebind-${def.id}`}
                      onClick={() => {
                        setConflictMsg(null);
                        setRecordingId(isRecording ? null : def.id);
                      }}
                      onKeyDown={(e) => {
                        if (!isRecording) return;
                        e.preventDefault();
                        e.stopPropagation();
                        if (e.key === "Escape") {
                          setRecordingId(null);
                          return;
                        }
                        const combo = eventToShortcutCombo(e);
                        if (!combo) return;
                        const conflict = detectShortcutConflict(def.id, combo, shortcuts);
                        if (conflict) {
                          const conflictDef = SHORTCUT_DEFINITIONS.find((d) => d.id === conflict);
                          setConflictMsg(
                            `"${formatShortcut(combo)}" is already bound to "${conflictDef?.label || conflict}".`
                          );
                          return;
                        }
                        setConflictMsg(null);
                        onUpdateShortcut(def.id, combo);
                        setRecordingId(null);
                      }}
                      className={`shrink-0 rounded border px-2.5 py-1 font-mono text-xs transition ${
                        isRecording
                          ? "border-[var(--ob-accent)] bg-[var(--ob-accent-soft)] text-[var(--ob-accent)]"
                          : "border-[var(--ob-border)] bg-[var(--ob-surface)] text-[var(--ob-ink)] hover:border-[var(--ob-accent)]"
                      }`}
                    >
                      {isRecording ? "Press keys..." : formatShortcut(currentCombo)}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div
            data-testid="about-oddbrick-tickets-section"
            className="rounded-lg border border-[var(--ob-border)] bg-[var(--ob-bg)] px-3 py-2.5 flex items-center justify-between gap-3 text-xs"
          >
            <div className="min-w-0">
              <div className="font-semibold text-[var(--ob-ink)]">
                About Tickets by Oddbrick
              </div>
              <div className="text-[11px] text-[var(--ob-ink-muted)] font-mono">
                <span data-testid="about-version">{displayVersion}</span>
                <span> · Built {buildDate}</span>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0 text-[11px]">
              <a
                href="https://tickets.oddbrick.in/documentation/changelog/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-[var(--ob-accent)] hover:underline"
              >
                Changelog
              </a>
              <a
                href="https://tickets.oddbrick.in/documentation/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-[var(--ob-accent)] hover:underline"
              >
                Documentation
              </a>
            </div>
          </div>
        </div>
        )}
            </div>
          </Scale>
        </div>
      )}
    </Presence>
  );
}

