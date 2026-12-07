import { Surface, Skeleton } from "@/components/ui/skeleton";

export default function MyWorkLoading() {
  return (
    <main className="min-h-screen bg-[var(--ob-bg)] p-4 sm:p-6">
      <div className="w-full space-y-5">
        <div className="border-b border-[var(--ob-border)] pb-4 space-y-2">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-3.5 w-72" />
        </div>
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Surface
              key={i}
              variant="card"
              className="flex items-center justify-between gap-4 rounded-lg border border-[var(--ob-border)] p-3.5"
            >
              <div className="space-y-2 flex-1">
                <Skeleton className="h-3.5 w-36" />
                <Skeleton className="h-4 w-3/5" />
              </div>
              <Skeleton className="h-5 w-24 rounded" />
            </Surface>
          ))}
        </div>
      </div>
    </main>
  );
}
