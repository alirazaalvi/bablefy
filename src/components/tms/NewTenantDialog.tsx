import { useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { REGIONS, useTenant } from "@/lib/tenant";

export function TenantForm({ onDone }: { onDone?: () => void }) {
  const { createTenant } = useTenant();
  const [name, setName] = useState("");
  const [region, setRegion] = useState(REGIONS[0]!);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { await createTenant(name, region); toast.success(`${name} created`); onDone?.(); }
    catch (err) { toast.error(err instanceof Error ? err.message : "Could not create organization"); }
    finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-1.5"><Label htmlFor="org-name">Organization name</Label><Input id="org-name" required minLength={2} maxLength={80} placeholder="Acme Corp" value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="space-y-1.5"><Label htmlFor="org-region">Data region</Label>
        <select id="org-region" value={region} onChange={(e) => setRegion(e.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
          {REGIONS.map((r) => <option key={r}>{r}</option>)}
        </select>
      </div>
      <DialogFooter><Button type="submit" disabled={busy}>Create organization</Button></DialogFooter>
    </form>
  );
}

export function NewTenantDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>New organization</DialogTitle><DialogDescription>Each organization has its own projects, team and data, isolated from others.</DialogDescription></DialogHeader>
        <TenantForm onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
