// A number on the dashboard that opens the strings behind it. The strings screen shows one project at a time, so a
// number spread over several projects asks which one first.
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface Place {
  id: string;
  label: string;
  count?: number;
  search: Record<string, string>;
}

export function NumberLink({
  places,
  label,
  className,
  children,
}: {
  places: Place[];
  /** Said by screen readers in place of the bare figure. */
  label: string;
  className: string;
  children: ReactNode;
}) {
  if (places.length <= 1)
    return (
      <Link
        to="/strings"
        search={(places[0]?.search ?? {}) as never}
        className={className}
        aria-label={label}
      >
        {children}
      </Link>
    );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={className} aria-label={label}>
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-1">
        <ul aria-label="Choose a project">
          {places.map((p) => (
            <li key={p.id}>
              <Link
                to="/strings"
                search={p.search as never}
                className="flex justify-between gap-3 rounded px-3 py-2 text-sm hover:bg-accent"
              >
                <span className="truncate">{p.label}</span>
                {p.count !== undefined && (
                  <span className="font-mono text-xs text-muted-foreground">
                    {p.count.toLocaleString()}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
