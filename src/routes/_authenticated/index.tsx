import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight, GitCommit, Sparkles } from "lucide-react";
import { PageHeader, StatusBadge } from "@/components/tms/status";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Dashboard · Lokalize Enterprise" },
      { name: "description", content: "Localization overview: completion by language, QA health and AI throughput." },
      { property: "og:title", content: "Dashboard · Lokalize Enterprise" },
      { property: "og:description", content: "Localization overview: completion by language, QA health and AI throughput." },
    ],
  }),
  component: Dashboard,
});

const KPIS = [
  { label: "Total keys", value: "48,219", delta: "+1,204 this week" },
  { label: "Words translated", value: "1.92M", delta: "+8.4%" },
  { label: "Open QA issues", value: "37", delta: "-12 since Mon", tone: "text-danger" },
  { label: "AI-assisted share", value: "64%", delta: "+5pt", tone: "text-ai" },
];
const LANGS = [
  { code: "ES", name: "Spanish", pct: 96, s: "text-success" }, { code: "DE", name: "German", pct: 82, s: "text-warning" },
  { code: "JA", name: "Japanese", pct: 71, s: "text-ai" }, { code: "FR", name: "French", pct: 58, s: "text-danger" },
  { code: "PT", name: "Portuguese", pct: 89, s: "text-success" }, { code: "KO", name: "Korean", pct: 44, s: "text-danger" },
];

function Gauge({ pct, className }: { pct: number; className: string }) {
  const r = 26, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 64 64" className="size-16 -rotate-90">
      <circle cx="32" cy="32" r={r} className="fill-none stroke-secondary" strokeWidth="6" />
      <circle cx="32" cy="32" r={r} className={cn("fill-none stroke-current", className)} strokeWidth="6" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} />
    </svg>
  );
}

function Dashboard() {
  return (
    <div>
      <PageHeader title="Dashboard" subtitle="Acme Corp · 12 projects · 18 target locales" actions={<Link to="/strings" className="flex items-center gap-1 rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground">Open Strings <ArrowUpRight className="size-3.5" /></Link>} />
      <div className="grid gap-6 p-5 lg:p-8">
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {KPIS.map((k) => (
            <div key={k.label} className="panel p-5">
              <div className="text-xs uppercase  text-muted-foreground">{k.label}</div>
              <div className={cn("mt-1 font-mono text-2xl font-medium", k.tone)}>{k.value}</div>
              <div className="text-xs text-muted-foreground">{k.delta}</div>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <div className="col-span-1 xl:col-span-2 py-4">
            <div className="mb-3 text-xs font-medium">Completion by language</div>
            <div className="grid grid-cols-3 gap-4 2xl:grid-cols-6">
              {LANGS.map((l) => (
                <div key={l.code} className="flex flex-col items-center gap-1 py-4">
                  <div className="relative"><Gauge pct={l.pct} className={l.s} /><span className="absolute inset-0 grid place-items-center font-mono text-xs">{l.pct}%</span></div>
                  <div className="text-xs font-medium">{l.code}</div><div className="text-xs text-muted-foreground">{l.name}</div>
                </div>
              ))}
            </div>
            <div className="mt-4 text-xs font-medium">Weekly throughput (words)</div>
            <div className="mt-2 flex h-24 items-end gap-1">
              {[40, 52, 38, 61, 70, 66, 84, 79, 91, 72, 88, 95].map((h, i) => (
                <div key={i} className="flex flex-1 flex-col justify-end gap-px" style={{ height: "100%" }}>
                  <div className="rounded-t-sm bg-ai/70" style={{ height: `${h * 0.6}%` }} /><div className="bg-success/70" style={{ height: `${h * 0.4}%` }} />
                </div>
              ))}
            </div>
            <div className="mt-2 flex gap-3 text-xs text-muted-foreground"><span className="flex items-center gap-1"><span className="size-2 rounded-sm bg-ai/70" />AI translated</span><span className="flex items-center gap-1"><span className="size-2 rounded-sm bg-success/70" />Human approved</span></div>
          </div>
          <div className="panel p-5">
            <div className="mb-2 text-xs font-medium">Activity</div>
            <ul className="space-y-5 text-xs">
              {[
                { i: GitCommit, t: "142 keys extracted from main@4f2a9c", s: "untranslated" as const, w: "4m" },
                { i: Sparkles, t: "OpenAI translated 138 strings → DE, JA", s: "ai" as const, w: "6m" },
                { i: GitCommit, t: "Maria S. approved 52 ES strings", s: "approved" as const, w: "21m" },
                { i: GitCommit, t: "Lukas B. flagged checkout.cart.item_count", s: "review" as const, w: "1h" },
                { i: Sparkles, t: "DeepL glossary sync completed", s: "approved" as const, w: "3h" },
              ].map((a, i) => (
                <li key={i} className="flex gap-2">
                  <a.i className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  <div className="flex-1"><div>{a.t}</div><div className="mt-0.5 flex items-center gap-2"><StatusBadge status={a.s} /><span className="text-xs text-muted-foreground">{a.w} ago</span></div></div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
