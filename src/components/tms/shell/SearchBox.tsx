import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { tenantKey, useTenant } from "@/lib/tenant";
import {
  MIN_QUERY,
  resultTarget,
  searchWorkspace,
  totalResults,
  type SearchResult,
} from "@/lib/platform/api";

function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const GROUPS = [
  ["project", "Projects"],
  ["key", "Keys"],
  ["string", "Strings"],
] as const;

/** Global search over projects, keys and strings of the current organization (OPS-1). Press "/" to focus. */
export function SearchBox() {
  const { current } = useTenant();
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const term = useDebounced(q.trim());
  const enabled = term.length >= MIN_QUERY;
  const { data, isFetching, error } = useQuery({
    queryKey: tenantKey("search", current!.id, term),
    enabled,
    queryFn: () => searchWorkspace(current!.id, term),
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable)
      )
        return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (r: SearchResult) => {
    setOpen(false);
    setQ("");
    void navigate(resultTarget(r) as never);
  };
  const showPanel = open && enabled;
  return (
    <div className="relative hidden xl:block">
      <div className="flex h-9 w-44 items-center gap-2 rounded-md bg-secondary px-3 focus-within:w-72 transition-[width]">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          aria-label="Search keys, strings or projects"
          role="combobox"
          aria-expanded={showPanel}
          aria-controls="global-search-results"
          placeholder="Search keys..."
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
              inputRef.current?.blur();
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
      {showPanel && (
        <div
          id="global-search-results"
          role="listbox"
          aria-label="Search results"
          className="absolute right-0 top-11 z-50 max-h-96 w-96 overflow-auto rounded-md border border-border bg-popover p-2 shadow-lg"
        >
          {isFetching && !data ? (
            <p className="p-3 text-xs text-muted-foreground">Searching…</p>
          ) : error ? (
            <p role="alert" className="p-3 text-xs text-danger">
              Search failed. Try again.
            </p>
          ) : !data || totalResults(data) === 0 ? (
            <p className="p-3 text-xs text-muted-foreground">No results for “{term}”.</p>
          ) : (
            GROUPS.map(
              ([type, label]) =>
                data[type].length > 0 && (
                  <div key={type} role="group" aria-label={label} className="mb-1">
                    <div className="px-2 py-1 text-xs font-semibold uppercase text-muted-foreground">
                      {label}
                    </div>
                    {data[type].map((r) => (
                      <button
                        key={`${type}${r.id}`}
                        role="option"
                        aria-selected={false}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => go(r)}
                        className="flex w-full flex-col rounded px-2 py-1.5 text-left hover:bg-accent"
                      >
                        <span className="truncate text-sm">{r.title}</span>
                        {r.subtitle && (
                          <span className="truncate text-xs text-muted-foreground">
                            {r.subtitle}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                ),
            )
          )}
        </div>
      )}
    </div>
  );
}
