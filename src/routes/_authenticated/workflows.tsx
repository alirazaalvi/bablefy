import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Bot, GitBranch, Play, ScanSearch, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { PageHeader } from "@/components/tms/status";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/workflows")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "AI Workflows · Lokalize Enterprise" },
      { name: "description", content: "Automation pipelines connecting commits, extraction, machine translation and review." },
      { property: "og:title", content: "AI Workflows · Lokalize Enterprise" },
      { property: "og:description", content: "Automation pipelines connecting commits, extraction, machine translation and review." },
    ],
  }),
  component: Workflows,
});

const FLOW = [
  { kind: "Trigger", title: "Code Commit to Main branch", meta: "github.com/acme/mobile-app", icon: GitBranch, tone: "primary", stat: "38 runs / 7d" },
  { kind: "Action", title: "Extract Untranslated Keys", meta: "i18n/*.json · ICU parser", icon: ScanSearch, tone: "danger", stat: "142 keys last run" },
  { kind: "Action", title: "Run OpenAI Auto-Translation", meta: "gpt · glossary enforced · ES DE JA FR", icon: Bot, tone: "ai", stat: "98.2% QA pass" },
  { kind: "Action", title: "Assign German strings to Reviewer", meta: "Lukas B. · SLA 24h", icon: UserCheck, tone: "warning", stat: "12 pending" },
];
const TONE: Record<string, string> = { primary: "text-primary bg-primary/15 border-primary/40", danger: "text-danger bg-danger/15 border-danger/40", ai: "text-ai bg-ai/15 border-ai/40", warning: "text-warning bg-warning/15 border-warning/40" };

function Workflows() {
  const [active, setActive] = useState(true);
  const [running, setRunning] = useState(-1);
  const run = () => {
    toast("Pipeline started");
    FLOW.forEach((_, i) => setTimeout(() => setRunning(i), i * 700));
    setTimeout(() => { setRunning(-1); toast.success("Pipeline completed in 2.8s"); }, FLOW.length * 700);
  };
  return (
    <div>
      <PageHeader title="AI Workflows" subtitle="Automation pipelines & MT engines" actions={
        <>
          <label className="flex items-center gap-2 text-xs text-muted-foreground"><Switch checked={active} onCheckedChange={setActive} />{active ? "Active" : "Paused"}</label>
          <Button variant="ghost" size="sm" onClick={run} className="flex items-center gap-1 rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"><Play className="size-3.5" /> Test run</Button>
        </>
      } />
      <div className="p-5 lg:p-8">
        <div className="bg-background p-5 lg:p-8">
          <div className="mb-6 flex items-center gap-2 text-xs"><span className="font-medium">Continuous Localization · main</span><span className="rounded bg-success/15 px-1.5 text-xs text-success">v12 deployed</span></div>
          <div className="flex flex-col gap-4 2xl:flex-row 2xl:gap-0">
            {FLOW.map((f, i) => (
              <div key={f.title} className="flex w-full min-w-0 flex-1 items-center">
                <div className={cn("panel w-full p-5 transition-all", running === i && "ring-2 ring-primary", !active && "opacity-50")}>
                  <div className="flex items-center justify-between"><span className="text-xs uppercase  text-muted-foreground">{f.kind} {i + 1}</span><span className={cn("grid size-6 place-items-center rounded border", TONE[f.tone])}><f.icon className="size-3.5" /></span></div>
                  <div className="mt-2 text-sm font-medium leading-snug">{f.title}</div>
                  <div className="mt-1 text-xs text-muted-foreground">{f.meta}</div>
                  <div className="mt-3 border-t border-border pt-2 font-mono text-xs text-muted-foreground">{f.stat}</div>
                </div>
                {i < FLOW.length - 1 && <div className={cn("hidden h-px w-6 shrink-0 2xl:block bg-border", running > i && "bg-primary")} />}
              </div>
            ))}
          </div>
        </div>
        <div className="mt-6 grid grid-cols-1 gap-4 xl:grid-cols-3">
          {[{ n: "OpenAI GPT", u: "812k chars / mo", q: "Glossary-aware" }, { n: "DeepL Pro", u: "524k chars / mo", q: "Formal tone (DE, FR)" }, { n: "Google Translate", u: "Fallback only", q: "Disabled for JA" }].map((e) => (
            <div key={e.n} className="panel flex items-center justify-between gap-4 p-5 text-xs">
              <div><div className="font-medium">{e.n}</div><div className="text-xs text-muted-foreground">{e.u} · {e.q}</div></div><Switch defaultChecked={e.n !== "Google Translate"} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
