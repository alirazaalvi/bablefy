import { useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { REGIONS, useTenant } from "@/lib/tenant";
import { errorMessage } from "@/lib/errors";

export function TenantForm({ onDone }: { onDone?: () => void }) {
  const { createTenant } = useTenant();
  const [name, setName] = useState("");
  const [region, setRegion] = useState(REGIONS[0]!);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 80) {
      setProblem("Organization name must be between 2 and 80 characters.");
      return;
    }
    setProblem(null);
    setBusy(true);
    try {
      await createTenant(trimmed, region);
      toast.success(`${trimmed} created`);
      onDone?.();
    } catch (err) {
      toast.error(errorMessage(err, "Could not create organization"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="org-name">Organization name</Label>
        <Input
          id="org-name"
          aria-invalid={!!problem}
          aria-describedby={problem ? "org-name-error" : undefined}
          placeholder="Acme Corp"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {problem && (
          <p id="org-name-error" role="alert" className="text-xs text-danger">
            {problem}
          </p>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="org-region">Data region</Label>
        <select
          id="org-region"
          value={region}
          onChange={(e) => setRegion(e.target.value)}
          className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
        >
          {REGIONS.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          Recorded as your preference, not a residency guarantee. See organization settings for the
          storage location.
        </p>
      </div>
      <DialogFooter>
        <Button type="submit" disabled={busy}>
          Create organization
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Shown instead of any workspace screen to users without a membership (TEN-6). */
export function FirstRunOrganization({ onSignOut }: { onSignOut: () => void }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-background px-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-8">
        <h1 className="text-2xl font-semibold">Create your organization</h1>
        <p className="mb-6 mt-1 text-sm text-muted-foreground">
          Projects, team members and translations live inside an organization. You can create or
          join more later.
        </p>
        <TenantForm />
        <button onClick={onSignOut} className="mt-4 text-sm text-muted-foreground">
          Sign out
        </button>
      </div>
    </div>
  );
}

export function NewTenantDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New organization</DialogTitle>
          <DialogDescription>
            Each organization has its own projects, team and data, isolated from others.
          </DialogDescription>
        </DialogHeader>
        <TenantForm onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
