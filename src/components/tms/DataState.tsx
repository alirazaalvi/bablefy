import { AlertTriangle, Inbox } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

interface DataStateProps {
  isLoading?: boolean | undefined;
  error?: Error | null | undefined;
  isEmpty?: boolean | undefined;
  onRetry?: (() => void) | undefined;
  emptyTitle?: string | undefined;
  emptyDescription?: string | undefined;
  /** A button or link that takes the next step out of the empty state. */
  emptyAction?: ReactNode;
  /** Number of placeholder rows while loading. */
  rows?: number | undefined;
  children: ReactNode;
}

/** Renders the loading, error (with Retry) or empty state of a data view; otherwise its children (UX-6). */
export function DataState({
  isLoading,
  error,
  isEmpty,
  onRetry,
  emptyTitle = "Nothing here yet",
  emptyDescription,
  emptyAction,
  rows = 4,
  children,
}: DataStateProps) {
  if (isLoading) {
    return (
      <div role="status" aria-busy="true" aria-label="Loading" className="panel space-y-3 p-6">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-11 w-full" />
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <div role="alert" className="panel flex flex-col items-center gap-3 px-6 py-12 text-center">
        <AlertTriangle className="size-6 text-danger" aria-hidden />
        <p className="text-sm font-medium">Something went wrong</p>
        <p className="max-w-md text-sm text-muted-foreground">{error.message}</p>
        {onRetry && (
          <Button variant="outline" onClick={onRetry}>
            Retry
          </Button>
        )}
      </div>
    );
  }
  if (isEmpty) {
    return (
      <div className="panel flex flex-col items-center gap-2 px-6 py-12 text-center">
        <Inbox className="size-6 text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium">{emptyTitle}</p>
        {emptyDescription && (
          <p className="max-w-md text-sm text-muted-foreground">{emptyDescription}</p>
        )}
        {emptyAction && <div className="mt-2">{emptyAction}</div>}
      </div>
    );
  }
  return <>{children}</>;
}
