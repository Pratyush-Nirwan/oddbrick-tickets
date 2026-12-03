import { ErrorPageShell } from "@/components/ErrorPageShell";

export default function NotFoundPage() {
  return (
    <ErrorPageShell
      code="404"
      title="Page not found"
      description="The page or resource you requested does not exist or may have been moved."
      variant="not-found"
    />
  );
}
