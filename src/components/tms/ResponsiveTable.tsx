import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Scrolls wide tables inside their container instead of the page (UX-3). */
export function ResponsiveTable({
  children,
  minWidth = 650,
  className,
}: {
  children: ReactNode;
  minWidth?: number;
  className?: string;
}) {
  return (
    <div
      className={cn("overflow-x-auto rounded-lg border border-border bg-card", className)}
      data-testid="responsive-table"
    >
      <div style={{ minWidth }}>{children}</div>
    </div>
  );
}
