import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export function Stat({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: ReactNode;
  note?: string;
  tone?: string;
}) {
  return (
    <div className="panel p-5">
      <div className="text-xs uppercase text-muted-foreground">{label}</div>
      <div className={cn("mt-1 font-mono text-2xl font-medium", tone)}>{value}</div>
      {note && <div className="text-xs text-muted-foreground">{note}</div>}
    </div>
  );
}

export function Section({
  title,
  hint,
  actions,
  children,
}: {
  title: string;
  hint?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {actions}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Th({ children, className }: { children?: ReactNode; className?: string }) {
  return <th className={cn("px-5 py-3 font-semibold", className)}>{children}</th>;
}
export const Td = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <td className={cn("px-5 py-3", className)}>{children}</td>
);

export function Pager({
  page,
  total,
  size,
  onPage,
}: {
  page: number;
  total: number;
  size: number;
  onPage: (p: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="flex items-center justify-between px-1 pt-3 text-xs text-muted-foreground">
      <span>
        {total.toLocaleString()} total · page {page} of {pages}
      </span>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

/** Asks for confirmation; `typed` makes the admin type an exact value (names, emails) before the action unlocks. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  action,
  typed,
  reason,
  destructive,
  busy,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description: ReactNode;
  action: string;
  typed?: string;
  reason?: boolean;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: (input: string) => void;
}) {
  const [value, setValue] = useState("");
  const [why, setWhy] = useState("");
  const locked = typed !== undefined && value.toLowerCase() !== typed.toLowerCase();
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setValue("");
          setWhy("");
        }
        onOpenChange(o);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {typed !== undefined && (
          <div className="space-y-1.5">
            <Label htmlFor="confirm-typed">
              Type <span className="font-mono">{typed}</span> to confirm
            </Label>
            <Input
              id="confirm-typed"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              autoComplete="off"
            />
          </div>
        )}
        {reason && (
          <div className="space-y-1.5">
            <Label htmlFor="confirm-reason">Reason (kept in the audit log)</Label>
            <Input
              id="confirm-reason"
              value={why}
              onChange={(e) => setWhy(e.target.value)}
              maxLength={300}
            />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={locked || busy}
            onClick={() => onConfirm(typed !== undefined ? value : why)}
          >
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
