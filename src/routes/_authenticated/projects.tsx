import { createFileRoute, Link } from "@tanstack/react-router";
import { GitBranch } from "lucide-react";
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

const P = [
  { n: "mobile-app-v3", repo: "acme/mobile-app", keys: 2418, langs: 12, pct: 84, fmt: "JSON · ICU" },
  { n: "web-dashboard", repo: "acme/dashboard", keys: 5102, langs: 18, pct: 91, fmt: "XLIFF 2.0" },
  { n: "marketing-site", repo: "acme/www", keys: 864, langs: 9, pct: 62, fmt: "Markdown" },
  { n: "checkout-sdk", repo: "acme/checkout", keys: 312, langs: 24, pct: 97, fmt: "Android XML · iOS strings" },
  { n: "help-center", repo: "acme/docs", keys: 11240, langs: 6, pct: 48, fmt: "HTML" },
];

function Projects() {
  return (
    <div>
      <PageHeader title="Projects" subtitle={`${P.length} repositories connected`} />
      <div className="p-5 lg:p-8">
        <div className="panel overflow-x-auto divide-y divide-border">
          {P.map((p) => (
            <Link to="/strings" key={p.n} className="grid grid-cols-[minmax(240px,1fr)_110px_100px_160px] min-w-[730px] items-center gap-4 px-5 py-5 text-xs hover:bg-accent/50">
              <div><div className="font-mono font-medium">{p.n}</div><div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"><GitBranch className="size-3" />{p.repo} · <Pill>{p.fmt}</Pill></div></div>
              <div className="font-mono">{p.keys.toLocaleString()} <span className="text-muted-foreground">keys</span></div>
              <div className="font-mono">{p.langs} <span className="text-muted-foreground">locales</span></div>
              <div className="flex items-center gap-2"><div className="h-1.5 flex-1 rounded bg-secondary"><div className={`h-1.5 rounded ${p.pct > 90 ? "bg-success" : p.pct > 70 ? "bg-warning" : "bg-danger"}`} style={{ width: `${p.pct}%` }} /></div><span className="w-8 font-mono">{p.pct}%</span></div>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
