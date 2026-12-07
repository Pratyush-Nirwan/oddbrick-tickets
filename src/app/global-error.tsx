"use client";

import { useEffect } from "react";
import "./globals.css";
import { ErrorPageShell } from "@/components/ErrorPageShell";

export default function GlobalErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled global error", { digest: error.digest });
  }, [error.digest]);

  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <ErrorPageShell
          code="500"
          title="Application error"
          description="Tickets by Oddbrick encountered a critical error while rendering this page. Retry or return to the workspace."
          variant="error"
          digest={error.digest}
          onRetry={reset}
        />
      </body>
    </html>
  );
}
