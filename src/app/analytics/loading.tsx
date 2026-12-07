import { Surface, Skeleton } from "@/components/ui/skeleton";

export default function OrgAnalyticsLoading() {
  return (
    <main className="min-h-screen bg-[var(--ob-bg)] p-4 sm:p-6">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="border-b border-[var(--ob-border)] pb-4 space-y-2">
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-3.5 w-80" />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <Surface
              key={i}
              variant="card"
              className="rounded-lg border border-[var(--ob-border)] p-4 space-y-2"
            >
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-6 w-14" />
              <Skeleton className="h-3 w-24" />
            </Surface>
          ))}
        </div>
      </div>
    </main>
  );
}
