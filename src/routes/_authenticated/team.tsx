import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Check, Minus, UserPlus } from "lucide-react";
import { PageHeader } from "@/components/tms/status";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/team")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Team & RBAC · Lokalize Enterprise" },
      { name: "description", content: "Role permissions matrix and linguist language-pair assignments." },
      { property: "og:title", content: "Team & RBAC · Lokalize Enterprise" },
      { property: "og:description", content: "Role permissions matrix and linguist language-pair assignments." },
    ],
  }),
  component: Team,
});

const ROLES = ["Tenant Admin", "Project Manager", "Translator", "Linguistic Reviewer"];
const PERMS = [
  { g: "Tenant", p: ["Manage billing", "Manage SSO & SCIM", "Switch organizations"] },
  { g: "Projects", p: ["Create projects", "Configure MT engines", "Export / import files"] },
  { g: "Strings", p: ["Edit translations", "Approve translations", "Delete keys", "Run AI translate"] },
];
const INITIAL: Record<string, boolean[]> = {
  "Manage billing": [true, false, false, false], "Manage SSO & SCIM": [true, false, false, false], "Switch organizations": [true, true, false, false],
  "Create projects": [true, true, false, false], "Configure MT engines": [true, true, false, false], "Export / import files": [true, true, true, false],
  "Edit translations": [true, true, true, true], "Approve translations": [true, true, false, true], "Delete keys": [true, false, false, false], "Run AI translate": [true, true, true, false],
};
const PEOPLE = [
  { n: "Maria S.", r: "Translator", pairs: ["EN ➔ ES"], c: "bg-success/20 text-success" },
  { n: "Lukas B.", r: "Linguistic Reviewer", pairs: ["EN ➔ DE"], c: "bg-warning/20 text-warning" },
  { n: "Aiko N.", r: "Translator", pairs: ["EN ➔ JA"], c: "bg-ai/20 text-ai" },
  { n: "Camille D.", r: "Linguistic Reviewer", pairs: ["EN ➔ FR", "ES ➔ FR"], c: "bg-primary/20 text-primary" },
];

function Team() {
  const [m, setM] = useState(INITIAL);
  return (
    <div>
      <PageHeader title="Team & RBAC" subtitle="Acme Corp · 24 members · 4 roles" actions={<Button variant="outline" className="border-primary/25 bg-primary/5 text-primary shadow-none"><UserPlus />Invite member</Button>} />
      <div className="grid gap-0 p-5 lg:p-8">
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full min-w-[650px] table-fixed text-sm">
            <thead><tr className="border-b border-border bg-muted/50 text-left text-xs text-muted-foreground">
              <th className="w-[32%] px-6 py-4 font-semibold">Permission</th>{ROLES.map((r) => <th key={r} className="px-3 py-4 text-center font-semibold">{r}</th>)}
            </tr></thead>
            <tbody>
              {PERMS.map((g) => [
                <tr key={g.g}><td colSpan={5} className="bg-primary/5 px-6 py-3 text-xs font-semibold uppercase text-primary">{g.g}</td></tr>,
                ...g.p.map((p) => (
                  <tr key={p} className="border-t border-border/60">
                    <td className="px-6 py-3">{p}</td>
                    {ROLES.map((r, i) => (
                      <td key={r} className="px-6 py-3 text-center">
                        <Button variant="ghost" size="icon" aria-label={`${p} · ${r}`} aria-pressed={!!m[p]?.[i]} onClick={() => setM((s) => ({ ...s, [p]: (s[p] ?? []).map((v, j) => (j === i ? !v : v)) }))}
                          className={cn("mx-auto grid size-7 place-items-center rounded border", m[p]?.[i] ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground")}>
                          {m[p]?.[i] ? <Check className="size-3.5" /> : <Minus className="size-3.5" />}
                        </Button>
                      </td>
                    ))}
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        </div>
        <h2 className="mb-5 mt-10 text-base font-semibold">Language assignments</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {PEOPLE.map((p) => (
            <div key={p.n} className="panel p-5">
              <div className="flex items-center gap-3"><span className={cn("grid size-10 place-items-center rounded-lg text-sm font-semibold", p.c)}>{p.n.split(" ").map((x) => x[0]).join("")}</span>
                <div><div className="text-sm font-semibold">{p.n}</div><div className="text-xs text-muted-foreground">{p.r}</div></div></div>
              <div className="mt-3 flex flex-wrap gap-1">{p.pairs.map((x) => <span key={x} className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-xs">{x}</span>)}</div>
              <div className="mt-4 text-xs text-muted-foreground">Restricted to assigned pairs only</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
