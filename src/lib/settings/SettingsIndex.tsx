import { useEffect, useState, type RefObject } from "react";
import { cn } from "@/lib/utils";

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/**
 * "On this page" for a long settings page: it lists the sections that are actually showing (some depend on plan and
 * role, and load as data arrives), jumps to one, and marks the one in view.
 */
export function SettingsIndex({ container }: { container: RefObject<HTMLElement | null> }) {
  const [items, setItems] = useState<{ id: string; label: string }[]>([]);
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    const read = () => {
      const found = [...root.querySelectorAll<HTMLElement>(":scope > section[aria-label]")].map(
        (el) => {
          const label = el.getAttribute("aria-label")!;
          if (!el.id) el.id = `settings-${slug(label)}`;
          return { id: el.id, label };
        },
      );
      setItems((old) => (JSON.stringify(old) === JSON.stringify(found) ? old : found));
    };
    read();
    const mo = new MutationObserver(read);
    mo.observe(root, { childList: true });
    return () => mo.disconnect();
  }, [container]);
  useEffect(() => {
    if (!items.length || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id);
      },
      { rootMargin: "0px 0px -70% 0px" },
    );
    for (const i of items) {
      const el = document.getElementById(i.id);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [items]);
  if (items.length < 3) return null;
  return (
    <nav
      aria-label="On this page"
      className="sticky top-4 hidden w-52 shrink-0 self-start xl:block"
    >
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        On this page
      </p>
      <ul className="space-y-0.5 border-l border-border">
        {items.map((i) => (
          <li key={i.id}>
            <a
              href={`#${i.id}`}
              aria-current={active === i.id ? "location" : undefined}
              onClick={(e) => {
                e.preventDefault();
                document
                  .getElementById(i.id)
                  ?.scrollIntoView({ behavior: "smooth", block: "start" });
                history.replaceState(null, "", `#${i.id}`);
              }}
              className={cn(
                "-ml-px block border-l-2 py-1 pl-3 text-sm",
                active === i.id
                  ? "border-primary font-medium text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {i.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
