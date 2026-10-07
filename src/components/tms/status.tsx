import { cn } from "@/lib/utils";
import type { Status } from "@/lib/tms-data";

export const STATUS_META: Record<Status, { label: string; text: string; bg: string; dot: string; bar: string }> = {
  approved: { label: "Approved", text: "text-success", bg: "bg-success/12 border-success/30", dot: "bg-success", bar: "bg-success" },
  review: { label: "In Review", text: "text-warning", bg: "bg-warning/12 border-warning/30", dot: "bg-warning", bar: "bg-warning" },
  untranslated: { label: "Untranslated", text: "text-danger", bg: "bg-danger/12 border-danger/30", dot: "bg-danger", bar: "bg-danger" },
  ai: { label: "AI Translated", text: "text-ai", bg: "bg-ai/12 border-ai/30", dot: "bg-ai", bar: "bg-ai" },
};

export function StatusBadge({ status, className }: { status: Status; className?: string }) {
  const m = STATUS_META[status];
  return (
    <span className={cn("inline-flex items-center gap-1 rounded border px-1.5 py-px text-[11px] font-medium", m.bg, m.text, className)}>
      <span className={cn("size-1.5 rounded-full", m.dot)} />
      {m.label}
    </span>
  );
}

export function Pill({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center rounded border border-border bg-secondary px-1.5 py-px text-[11px] text-muted-foreground", className)}>{children}</span>;
}

export function Tokenized({ text }: { text: string }) {
  const parts = text.split(/(\{[^}]+\})/g);
  return (
    <>
      {parts.map((p, i) => (p.startsWith("{") ? <span key={i} className="token-chip">{p}</span> : <span key={i}>{p}</span>))}
    </>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-4 border-b border-border px-5 py-3">
      <div>
        <h1 className="text-base font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-2">{actions}</div>
    </div>
  );
}
