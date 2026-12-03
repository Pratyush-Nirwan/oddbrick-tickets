"use client";

import { useEffect } from "react";
import { ErrorPageShell } from "@/components/ErrorPageShell";

export default function AppErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled route error", { digest: error.digest });
  }, [error.digest]);

  return (
    <ErrorPageShell
      code="500"
      title="Something went wrong"
      description="An unexpected error interrupted this view. You can retry loading the page or return to the workspace."
      variant="error"
      digest={error.digest}
      onRetry={reset}
    />
  );
}
