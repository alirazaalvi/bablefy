import { useEffect, useId, useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { LOCALE_RE, localeName, searchLocales } from "@/lib/locales";
import { cn } from "@/lib/utils";

interface Props {
  id?: string | undefined;
  "aria-label"?: string | undefined;
  value: string;
  onChange: (value: string) => void;
  /** Comma-separated list of codes instead of a single code. */
  multiple?: boolean | undefined;
  /** Codes that cannot be chosen again (already in the project). */
  exclude?: string[] | undefined;
  placeholder?: string | undefined;
  className?: string | undefined;
  disabled?: boolean | undefined;
}

const SPLIT = /[\s,]+/;

/**
 * A text field for language codes that suggests languages by name or code as you type. Pick one from the list or type any
 * valid code (pt-BR, sr-Latn, es-419...). In `multiple` mode the field holds a comma-separated list.
 */
export function LocaleInput({
  id,
  value,
  onChange,
  multiple = false,
  exclude = [],
  placeholder,
  className,
  disabled,
  ...rest
}: Props) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const tokens = multiple ? value.split(SPLIT).filter(Boolean) : [value.trim()].filter(Boolean);
  // What is being typed now: the text after the last separator (or the whole field for a single code).
  const prefix = multiple
    ? value.slice(0, value.length - (value.split(/[\s,]+/).pop() ?? "").length)
    : "";
  const current = multiple ? (value.split(SPLIT).pop() ?? "") : value.trim();
  const taken = useMemo(
    () => [...exclude, ...(multiple ? tokens.slice(0, current ? -1 : undefined) : [])],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [exclude.join(","), value, multiple],
  );
  const options = useMemo(() => {
    const found = searchLocales(current, taken);
    const custom =
      current &&
      LOCALE_RE.test(current) &&
      !found.some((o) => o.code.toLowerCase() === current.toLowerCase()) &&
      !taken.some((c) => c.toLowerCase() === current.toLowerCase())
        ? [{ code: current, name: `Use “${current}”`, custom: true }]
        : [];
    return [...found.map((o) => ({ ...o, custom: false })), ...custom];
  }, [current, taken]);

  const pick = (code: string) => {
    onChange(multiple ? `${prefix}${code}, ` : code);
    setActive(0);
    if (!multiple) setOpen(false);
  };

  const shown = open && options.length > 0;
  // The list is long, so keep the highlighted language in view while moving with the keyboard.
  useEffect(() => {
    if (shown)
      document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [active, shown, listId]);
  // While the list is open, the first Escape closes only the list. A dialog around the field listens for Escape on the
  // document before React sees the key, so this listener sits on the window, earlier still, and stops the event there.
  useEffect(() => {
    if (!shown) return;
    const close = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [shown]);
  const named = tokens.filter((t) => LOCALE_RE.test(t) && localeName(t) !== t);
  return (
    <div className={cn("relative", className)}>
      <Input
        id={id}
        role="combobox"
        aria-label={rest["aria-label"]}
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && options.length) {
            e.preventDefault();
            setOpen(true);
            setActive((a) => (a + 1) % options.length);
          } else if (e.key === "ArrowUp" && options.length) {
            e.preventDefault();
            setActive((a) => (a - 1 + options.length) % options.length);
          } else if (e.key === "Enter" && shown && options[active] && current) {
            // Choosing a suggestion must not also submit the form.
            e.preventDefault();
            pick(options[active]!.code);
          }
        }}
      />
      {shown && (
        <ul
          id={listId}
          role="listbox"
          // Floating, not in the flow: closing it (on blur) must not move the buttons below the field, or a click on one
          // would land on the wrong spot. Escape or clicking away dismisses it.
          className="absolute left-0 top-full z-50 mt-1 max-h-60 w-full min-w-56 overflow-auto rounded-md border border-border bg-popover p-1 text-sm text-popover-foreground shadow-md"
        >
          {options.map((o, i) => (
            <li
              key={o.code}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // mousedown, not click: the input would lose focus (and close the list) first
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o.code);
              }}
              onMouseEnter={() => setActive(i)}
              className={cn(
                "flex cursor-pointer items-center justify-between gap-3 rounded-sm px-2 py-1.5",
                i === active && "bg-accent text-accent-foreground",
              )}
            >
              <span>{o.name}</span>
              {!o.custom && (
                <span className="font-mono text-xs text-muted-foreground">{o.code}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {multiple && named.length > 0 && (
        <p className="mt-1 text-xs text-muted-foreground">
          {named.map((t) => `${localeName(t)} (${t})`).join(" · ")}
        </p>
      )}
    </div>
  );
}
