import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface MoreItem {
  label: string;
  onSelect: () => void;
}

/**
 * The seldom-used actions of a toolbar behind one button, so the everyday ones stay easy to see. Keyboard: Enter or
 * Arrow Down opens it, Arrow keys move, Enter chooses, Escape closes and returns focus. Hidden when there is nothing in it.
 */
export function MoreMenu({ label = "More actions", items }: { label?: string; items: MoreItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  if (items.length === 0) return null;
  const move = (e: React.KeyboardEvent, delta: number) => {
    e.preventDefault();
    const all = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    all[(at + delta + all.length) % all.length]?.focus();
  };
  return (
    <div ref={root} className="relative">
      <Button
        ref={trigger}
        variant="ghost"
        size="sm"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className="rounded border border-border bg-card px-2.5 py-1 text-xs hover:bg-accent"
      >
        More <ChevronDown className="size-3.5" aria-hidden />
        <span className="sr-only"> actions</span>
      </Button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
              trigger.current?.focus();
            } else if (e.key === "ArrowDown") move(e, 1);
            else if (e.key === "ArrowUp") move(e, -1);
          }}
          className="absolute right-0 z-30 mt-1 min-w-48 rounded-md border border-border bg-card p-1 shadow-md"
        >
          {items.map((i) => (
            <button
              key={i.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                i.onSelect();
              }}
              className="block w-full rounded px-2.5 py-1.5 text-left text-sm hover:bg-accent focus:bg-accent focus:outline-none"
            >
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
