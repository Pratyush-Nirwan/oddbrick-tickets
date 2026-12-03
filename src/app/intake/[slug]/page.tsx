"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { CheckCircle2, Send } from "lucide-react";
import { Skeleton, SkeletonRegion, Surface } from "@/components/ui/skeleton";

interface PublicIntakeForm {
  slug: string;
  title: string;
  description: string;
}

export default function PublicIntakePage() {
  const params = useParams<{ slug: string }>();
  const searchParams = useSearchParams();
  const slug = params?.slug || "";

  const [form, setForm] = useState<PublicIntakeForm | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [token, setToken] = useState(() => searchParams?.get("token") || "");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdKey, setCreatedKey] = useState<string | null>(null);

  const loadForm = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/intake/${encodeURIComponent(slug)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Intake form unavailable");
      setForm(data.form);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Intake form unavailable");
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    loadForm();
  }, [loadForm]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/intake/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, name, email, title, description }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Submission failed");
      setCreatedKey(data.ticketKey);
      setTitle("");
      setDescription("");
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Submission failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--pw-bg)] text-[var(--pw-ink)] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-lg border border-[var(--pw-border)] bg-[var(--pw-surface)] p-6 shadow-[var(--pw-shadow)] space-y-4">
        {error && (
          <div className="rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
            <span>{error}</span>
            <button
              type="button"
              onClick={loadForm}
              className="rounded border border-red-500/40 px-2 py-0.5 text-[11px] font-medium"
            >
              Retry
            </button>
          </div>
        )}

        <SkeletonRegion
          isLoading={loading}
          hasData={Boolean(form) || Boolean(error)}
          skeleton={
            <Surface variant="card" className="space-y-3" aria-hidden="true">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-24 w-full" />
            </Surface>
          }
        >
          {form && (
            <>
              <div className="border-b border-[var(--pw-border)] pb-3">
                <h1 className="text-base font-bold text-[var(--pw-ink)]">{form.title}</h1>
                {form.description && (
                  <p className="mt-1 text-xs text-[var(--pw-ink-secondary)]">
                    {form.description}
                  </p>
                )}
              </div>

              {createdKey && (
                <div className="rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    Submitted! Reference ticket: <strong className="font-mono">{createdKey}</strong>
                  </span>
                </div>
              )}

              {submitError && (
                <div className="rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {submitError}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-3 text-xs">
                <div>
                  <label className="block font-medium text-[var(--pw-ink-secondary)] mb-1">
                    Intake Token
                  </label>
                  <input
                    type="password"
                    required
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="pw_in_..."
                    className="w-full rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-3 py-1.5 font-mono text-xs text-[var(--pw-ink)]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-[var(--pw-ink-secondary)] mb-1">
                      Your Name
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ada Lovelace"
                      className="w-full rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-3 py-1.5 text-xs text-[var(--pw-ink)]"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[var(--pw-ink-secondary)] mb-1">
                      Your Email
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="ada@example.com"
                      className="w-full rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-3 py-1.5 text-xs text-[var(--pw-ink)]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-[var(--pw-ink-secondary)] mb-1">
                    Summary
                  </label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Short description of the issue or request"
                    className="w-full rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] px-3 py-1.5 text-xs text-[var(--pw-ink)]"
                  />
                </div>

                <div>
                  <label className="block font-medium text-[var(--pw-ink-secondary)] mb-1">
                    Details
                  </label>
                  <textarea
                    rows={4}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Steps to reproduce, expected behavior, or context..."
                    className="w-full rounded border border-[var(--pw-border)] bg-[var(--pw-bg)] p-2.5 text-xs text-[var(--pw-ink)]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded bg-[var(--pw-accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--pw-accent-hover)] disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  {submitting ? "Submitting" : "Submit Request"}
                </button>
              </form>
            </>
          )}
        </SkeletonRegion>
      </div>
    </div>
  );
}

