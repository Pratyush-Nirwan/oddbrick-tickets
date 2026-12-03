import { Skeleton, Surface } from "@/components/ui/skeleton";

export default function IntakeLoading() {
  return (
    <Surface
      variant="page"
      aria-label="Loading intake form"
      aria-busy="true"
      className="min-h-screen bg-[var(--pw-bg)] flex items-center justify-center p-4"
    >
      <Surface
        variant="card"
        aria-hidden="true"
        className="w-full max-w-lg rounded-lg border border-[var(--pw-border)] bg-[var(--pw-surface)] p-6 space-y-3"
      >
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-24 w-full" />
      </Surface>
    </Surface>
  );
}

