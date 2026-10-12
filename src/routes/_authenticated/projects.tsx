import { createFileRoute, Link } from "@tanstack/react-router";
import { GitBranch, Plus } from "lucide-react";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/lib/tenant";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader, Pill } from "@/components/tms/status";

export const Route = createFileRoute("/_authenticated/projects")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Projects · Lokalize Enterprise" },
      { name: "description", content: "Connected repositories and their target language coverage." },
      { property: "og:title", content: "Projects · Lokalize Enterprise" },
      { property: "og:description", content: "Connected repositories and their target language coverage." },
    ],
  }),
  component: Projects,
});

const FORMATS = ["JSON · ICU", "XLIFF 2.0", "Markdown", "Android XML · iOS strings", "HTML", "YAML"];

function Projects() {
  const { current, can } = useTenant();
  const qc = useQueryClient();
  const orgId = current!.id;
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", repo: "", format: FORMATS[0]!, locales: 1 });
  const { data: P = [], isLoading } = useQuery({
    queryKey: ["projects", orgId],
    queryFn: async () => {
      const { data, error } = await supabase.from("projects").select("*").eq("org_id", orgId).order("created_at");
      if (error) throw error;
      return data;
    },
  });
  const create = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("projects").insert({ org_id: orgId, name: form.name.trim(), repo: form.repo.trim(), format: form.format, locale_count: form.locales });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["projects", orgId] }); toast.success("Project created"); setOpen(false); setForm({ name: "", repo: "", format: FORMATS[0]!, locales: 1 }); },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not create project"),
  });
  const canManage = can(["owner", "admin", "manager"]);
  return (
    <div>
      <PageHeader title="Projects" subtitle={`${P.length} projects in ${current!.name}`} actions={canManage ? <Button onClick={() => setOpen(true)}><Plus /> New project</Button> : undefined} />
      <div className="p-5 lg:p-8">
        {isLoading ? <p className="text-sm text-muted-foreground">Loading projects…</p> : P.length === 0 ? (
          <div className="panel p-10 text-center">
            <h2 className="text-lg font-semibold">No projects yet</h2>
            <p className="mt-1 text-sm text-muted-foreground">Projects you add here are only visible to members of {current!.name}.</p>
            {canManage && <Button className="mt-5" onClick={() => setOpen(true)}><Plus /> New project</Button>}
          </div>
        ) : (
        <div className="panel overflow-x-auto divide-y divide-border">
          {P.map((p) => (
            <Link to="/strings" key={p.id} className="grid grid-cols-[minmax(240px,1fr)_110px_100px_160px] min-w-[730px] items-center gap-4 px-5 py-5 text-sm hover:bg-accent/50">
              <div><div className="font-mono font-medium">{p.name}</div><div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"><GitBranch className="size-3" />{p.repo || "No repository"} · <Pill>{p.format}</Pill></div></div>
              <div className="font-mono">{p.key_count.toLocaleString()} <span className="text-muted-foreground">keys</span></div>
              <div className="font-mono">{p.locale_count} <span className="text-muted-foreground">locales</span></div>
              <div className="flex items-center gap-2"><div className="h-1.5 flex-1 rounded bg-secondary"><div className={`h-1.5 rounded ${p.progress > 90 ? "bg-success" : p.progress > 70 ? "bg-warning" : "bg-danger"}`} style={{ width: `${p.progress}%` }} /></div><span className="w-8 font-mono">{p.progress}%</span></div>
            </Link>
          ))}
        </div>)}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>New project</DialogTitle><DialogDescription>Adds a project to {current!.name}.</DialogDescription></DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="pn">Name</Label><Input id="pn" required minLength={2} maxLength={80} placeholder="mobile-app" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="pr">Repository</Label><Input id="pr" maxLength={120} placeholder="org/repo" value={form.repo} onChange={(e) => setForm({ ...form, repo: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label htmlFor="pf">File format</Label><select id="pf" value={form.format} onChange={(e) => setForm({ ...form, format: e.target.value })} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">{FORMATS.map((f) => <option key={f}>{f}</option>)}</select></div>
              <div className="space-y-1.5"><Label htmlFor="pl">Target locales</Label><Input id="pl" type="number" min={1} max={200} value={form.locales} onChange={(e) => setForm({ ...form, locales: Number(e.target.value) || 1 })} /></div>
            </div>
            <DialogFooter><Button type="submit" disabled={create.isPending}>Create project</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
