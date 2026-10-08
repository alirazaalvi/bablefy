import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Check, Minus } from "lucide-react";
import { PageHeader } from "@/components/tms/status";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/team")({
  head: () => ({
    meta: [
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
      <PageHeader title="Team & RBAC" subtitle="Acme Corp · 24 members · 4 roles" actions={<button className="rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground">Invite member</button>} />
      <div className="grid gap-3 p-5">
        <div className="panel overflow-hidden">
          <table className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/50 text-left text-[10px] uppercase tracking-wider text-muted-foreground">
              <th className="px-3 py-2 font-medium">Permission</th>{ROLES.map((r) => <th key={r} className="px-3 py-2 text-center font-medium">{r}</th>)}
            </tr></thead>
            <tbody>
              {PERMS.map((g) => [
                <tr key={g.g}><td colSpan={5} className="bg-background px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-primary">{g.g}</td></tr>,
                ...g.p.map((p) => (
                  <tr key={p} className="border-t border-border/60">
                    <td className="px-3 py-1.5">{p}</td>
                    {ROLES.map((r, i) => (
                      <td key={r} className="px-3 py-1.5 text-center">
                        <button onClick={() => setM((s) => ({ ...s, [p]: s[p]!.map((v, j) => (j === i ? !v : v)) }))}
                          className={cn("mx-auto grid size-5 place-items-center rounded border", m[p]![i] ? "border-success/50 bg-success/15 text-success" : "border-border text-muted-foreground/50")}>
                          {m[p]![i] ? <Check className="size-3" /> : <Minus className="size-3" />}
                        </button>
                      </td>
                    ))}
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        </div>
        <div className="text-xs font-medium">Language assignments</div>
        <div className="grid grid-cols-4 gap-3">
          {PEOPLE.map((p) => (
            <div key={p.n} className="panel p-3">
              <div className="flex items-center gap-2"><span className={cn("grid size-8 place-items-center rounded-full text-xs font-semibold", p.c)}>{p.n.split(" ").map((x) => x[0]).join("")}</span>
                <div><div className="text-xs font-medium">{p.n}</div><div className="text-[10px] text-muted-foreground">{p.r}</div></div></div>
              <div className="mt-3 flex flex-wrap gap-1">{p.pairs.map((x) => <span key={x} className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px]">{x}</span>)}</div>
              <div className="mt-2 text-[10px] text-muted-foreground">Restricted to assigned pairs only</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
