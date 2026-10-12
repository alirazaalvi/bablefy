import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { AlertTriangle, Check, Copy, Image as ImageIcon, Pencil, Search, Sparkles, Wand2, X } from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LANGS, LANG_NAMES, STRINGS, type Lang, type Status, type StringKey } from "@/lib/tms-data";
import { PageHeader, Pill, STATUS_META, StatusBadge, Tokenized } from "@/components/tms/status";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/strings")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Strings Matrix · Lokalize Enterprise" },
      { name: "description", content: "Translation grid with per-language status, AI translate and approvals." },
      { property: "og:title", content: "Strings Matrix · Lokalize Enterprise" },
      { property: "og:description", content: "Translation grid with per-language status, AI translate and approvals." },
    ],
  }),
  component: StringsPage,
});

const FILTERS: { id: "all" | Status; label: string }[] = [
  { id: "all", label: "All" }, { id: "untranslated", label: "Untranslated" }, { id: "review", label: "In Review" }, { id: "approved", label: "Approved" }, { id: "ai", label: "AI Translated" },
];
const TAGS = ["Mobile App", "Checkout", "Landing Page"];

function StringsPage() {
  const [rows, setRows] = useState<StringKey[]>(STRINGS);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | Status>("all");
  const [tags, setTags] = useState<string[]>([]);
  const [targets, setTargets] = useState<Lang[]>([...LANGS]);
  const [open, setOpen] = useState<StringKey | null>(null);

  const visible = useMemo(() => rows.filter((r) => {
    if (q && !(r.key.includes(q.toLowerCase()) || r.source.toLowerCase().includes(q.toLowerCase()))) return false;
    if (tags.length && !tags.some((t) => r.tags.includes(t))) return false;
    if (filter !== "all" && !targets.some((l) => r.langs[l].status === filter)) return false;
    return true;
  }), [rows, q, filter, tags, targets]);

  const setAll = (key: string, s: Status) => setRows((rs) => rs.map((r) => r.key !== key ? r : {
    ...r, modified: "just now",
    langs: Object.fromEntries(LANGS.map((l) => [l, s === "ai" && r.langs[l].status !== "untranslated" ? r.langs[l] : { ...r.langs[l], status: s, pct: 100, value: r.langs[l].value || `[${l}] ${r.source}` }])) as StringKey["langs"],
  }));

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: rows.length };
    for (const f of FILTERS.slice(1)) c[f.id] = rows.filter((r) => targets.some((l) => r.langs[l].status === f.id)).length;
    return c;
  }, [rows, targets]);

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Strings" subtitle="mobile-app-v3 · 2,418 keys · branch main" actions={
        <>
          <Button variant="ghost" size="sm" className="rounded border border-border bg-card px-2.5 py-1 text-xs hover:bg-accent">Export XLIFF</Button>
          <Button variant="ghost" size="sm" onClick={() => { setRows((rs) => rs.map((r) => ({ ...r, langs: Object.fromEntries(LANGS.map((l) => [l, r.langs[l].status === "untranslated" ? { status: "ai", pct: 100, value: `[${l}] ${r.source}` } : r.langs[l]])) as StringKey["langs"] }))); toast.success("AI translated all untranslated strings"); }}
            className="flex items-center gap-1 rounded border border-ai/40 bg-ai/15 px-2.5 py-1 text-xs text-ai hover:bg-ai/25"><Sparkles className="size-3.5" /> Bulk AI Translate</Button>
        </>
      } />
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-4 lg:px-8">
        <div className="flex w-64 items-center gap-2 rounded border border-border bg-card px-2 py-1">
          <Search className="size-3.5 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter keys or values" className="flex-1 bg-transparent text-xs outline-none" />
        </div>
        <div className="flex items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 text-xs">
          <span className="rounded bg-secondary px-1.5 py-0.5 font-mono">EN-US</span><span className="text-muted-foreground">➔</span>
          {LANGS.map((l) => (
            <Button variant="ghost" size="sm" key={l} onClick={() => setTargets((t) => t.includes(l) ? (t.length > 1 ? t.filter((x) => x !== l) : t) : [...t, l])}
              className={cn("rounded px-1.5 py-0.5 font-mono uppercase", targets.includes(l) ? "bg-primary/15 text-primary" : "text-muted-foreground line-through")}>{l}</Button>
          ))}
        </div>
        <div className="h-4 w-px bg-border" />
        {FILTERS.map((f) => (
          <Button variant="ghost" size="sm" key={f.id} onClick={() => setFilter(f.id)}
            className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs", filter === f.id ? (f.id === "all" ? "border-primary/50 bg-primary/15 text-primary" : cn(STATUS_META[f.id].bg, STATUS_META[f.id].text)) : "border-border text-muted-foreground hover:text-foreground")}>
            {f.label}<span className="opacity-70">{counts[f.id]}</span>
          </Button>
        ))}
        <div className="h-4 w-px bg-border" />
        {TAGS.map((t) => (
          <Button variant="ghost" size="sm" key={t} onClick={() => setTags((s) => s.includes(t) ? s.filter((x) => x !== t) : [...s, t])}
            className={cn("rounded border px-2 py-0.5 text-xs", tags.includes(t) ? "border-foreground/40 bg-accent text-foreground" : "border-dashed border-border text-muted-foreground hover:text-foreground")}># {t}</Button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full min-w-[1150px] border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-background text-left text-xs uppercase  text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-5 py-4 font-medium">Key</th><th className="px-4 py-4 font-medium">Source · en-US</th>
              <th className="px-4 py-4 font-medium">Targets</th><th className="px-4 py-4 font-medium">Modified / Tags</th><th className="px-5 py-4 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.key} onClick={() => setOpen(r)} className={cn("cursor-pointer border-b border-border/70 hover:bg-card", open?.key === r.key && "bg-card")}>
                <td className="px-5 py-4 align-top">
                  <div className="flex items-center gap-1.5">
                    <code className="font-mono text-xs text-foreground">{r.key}</code>
                    <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); navigator.clipboard?.writeText(r.key); toast("Key copied"); }} className="text-muted-foreground hover:text-foreground"><Copy className="size-3" /></Button>
                    {r.screenshot && <span className="flex items-center gap-0.5 rounded bg-secondary px-1 text-xs text-muted-foreground"><ImageIcon className="size-2.5" />1</span>}
                  </div>
                </td>
                <td className="max-w-xs px-4 py-4 align-top text-foreground/90"><Tokenized text={r.source} /></td>
                <td className="px-4 py-4 align-top">
                  <div className="flex gap-2">
                    {targets.map((l) => {
                      const s = r.langs[l]; const m = STATUS_META[s.status];
                      return (
                        <div key={l} title={`${LANG_NAMES[l]}: ${m.label}`} className={cn("w-12 transition-opacity", filter !== "all" && s.status !== filter && "opacity-30")}>
                          <div className="flex justify-between font-mono text-xs"><span className="uppercase text-muted-foreground">{l}</span><span className={m.text}>{s.pct}</span></div>
                          <div className="mt-0.5 h-1 rounded bg-secondary"><div className={cn("h-1 rounded", m.bar)} style={{ width: `${Math.max(s.pct, 6)}%` }} /></div>
                        </div>
                      );
                    })}
                  </div>
                </td>
                <td className="px-4 py-4 align-top">
                  <div className="text-xs text-muted-foreground">{r.modified} · {r.author}</div>
                  <div className="mt-1 flex gap-1">{r.tags.map((t) => <Pill key={t}>{t}</Pill>)}</div>
                </td>
                <td className="px-5 py-4 align-top">
                  <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                    <IconBtn label="Edit" onClick={() => setOpen(r)}><Pencil className="size-3" /></IconBtn>
                    <IconBtn label="AI" className="text-ai" onClick={() => { setAll(r.key, "ai"); toast.success(`AI translated ${r.key}`); }}><Wand2 className="size-3" /></IconBtn>
                    <IconBtn label="Approve" className="text-success" onClick={() => { setAll(r.key, "approved"); toast.success(`Approved ${r.key}`); }}><Check className="size-3" /></IconBtn>
                  </div>
                </td>
              </tr>
            ))}
            {!visible.length && <tr><td colSpan={5} className="py-16 text-center text-muted-foreground">No strings match these filters.</td></tr>}
          </tbody>
        </table>
      </div>
      <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent side="right" className="w-full gap-0 overflow-y-auto border-border bg-background p-0 sm:max-w-[620px] [&>button]:hidden">
          {open && <CatEditor row={rows.find((r) => r.key === open.key) ?? open} onClose={() => setOpen(null)}
            onApprove={(l) => { setRows((rs) => rs.map((r) => r.key !== open.key ? r : { ...r, langs: { ...r.langs, [l]: { ...r.langs[l], status: "approved", pct: 100 } } })); toast.success(`${LANG_NAMES[l]} approved`); }} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function IconBtn({ children, label, onClick, className }: { children: React.ReactNode; label: string; onClick: () => void; className?: string }) {
  return <Button variant="ghost" size="sm" onClick={onClick} className={cn("flex items-center gap-1 rounded border border-border bg-card px-2 py-2 text-xs hover:bg-accent", className)}>{children}{label}</Button>;
}

function CatEditor({ row, onClose, onApprove }: { row: StringKey; onClose: () => void; onApprove: (l: Lang) => void }) {
  const [lang, setLang] = useState<Lang>("es");
  const [vals, setVals] = useState<Record<string, string>>({});
  const v = (l: Lang, form: string) => vals[`${l}.${form}`] ?? (form === "other" ? row.langs[l].value : form === "one" ? row.langs[l].value.replace("{count}", "1").replace(/s\b/, "") : "");
  const forms = row.plural ? ["zero", "one", "other"] : ["other"];
  const current = v(lang, "other");
  const tokens = row.source.match(/\{[^}]+\}/g) ?? [];
  const missing = tokens.filter((t) => !current.includes(t));
  const over = current.length > row.maxLen;
  const apply = (text: string) => { setVals((s) => ({ ...s, [`${lang}.other`]: text })); toast.success("Suggestion applied"); };

  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-3 border-b border-border p-4">
        <div className="flex-1">
          <SheetTitle className="font-mono text-sm">{row.key}</SheetTitle>
          <p className="mt-1 text-sm text-foreground/90"><Tokenized text={row.source} /></p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Pill className={over ? "border-danger/40 text-danger" : ""}>{current.length}/{row.maxLen} chars</Pill>
            {row.tags.map((t) => <Pill key={t}>{t}</Pill>)}<Pill>{row.author}</Pill>
          </div>
        </div>
        <div className="relative h-20 w-32 overflow-hidden rounded border border-border bg-card p-2">
          <div className="h-1.5 w-12 rounded bg-secondary" />
          <div className="mt-2 h-6 rounded border border-primary/60 bg-primary/10 px-1 text-[8px] leading-6 text-primary truncate">{row.source}</div>
          <div className="mt-1.5 h-1.5 w-20 rounded bg-secondary" /><div className="mt-1 h-1.5 w-14 rounded bg-secondary" />
          <span className="absolute bottom-1 right-1 rounded bg-background/80 px-1 text-[8px] text-muted-foreground">screen.png</span>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose} className="rounded p-1 text-muted-foreground hover:bg-accent"><X className="size-4" /></Button>
      </div>

      <Tabs value={lang} onValueChange={(x) => setLang(x as Lang)} className="border-b border-border p-4">
        <TabsList className="h-8 bg-card">
          {LANGS.map((l) => (
            <TabsTrigger key={l} value={l} className="h-6 gap-1.5 text-xs">
              <span className={cn("size-1.5 rounded-full", STATUS_META[row.langs[l].status].dot)} />{LANG_NAMES[l]}
            </TabsTrigger>
          ))}
        </TabsList>
        {LANGS.map((l) => (
          <TabsContent key={l} value={l} className="mt-3 space-y-2">
            <div className="flex items-center justify-between"><StatusBadge status={row.langs[l].status} /><span className="font-mono text-xs text-muted-foreground">{l}-{l.toUpperCase()}</span></div>
            {forms.map((f) => (
              <label key={f} className="block">
                <span className="mb-1 block font-mono text-xs uppercase  text-muted-foreground">{row.plural ? `plural · ${f}` : "translation"}</span>
                <textarea rows={2} value={v(l, f)} onChange={(e) => setVals((s) => ({ ...s, [`${l}.${f}`]: e.target.value }))}
                  className="w-full resize-none rounded border border-input bg-card px-2.5 py-2 text-sm outline-none focus:border-primary" placeholder={`Enter ${f} form…`} />
              </label>
            ))}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" className="rounded border border-border px-2.5 py-1 text-xs hover:bg-accent" onClick={() => toast("Draft saved")}>Save draft</Button>
              <Button variant="ghost" size="sm" className="flex items-center gap-1 rounded bg-success px-2.5 py-1 text-xs font-medium text-primary-foreground" onClick={() => onApprove(l)}><Check className="size-3.5" /> Approve</Button>
            </div>
          </TabsContent>
        ))}
      </Tabs>

      {(missing.length > 0 || over) && (
        <div className="mx-4 mt-4 rounded border border-danger/40 bg-danger/10 p-3 text-xs">
          <div className="mb-1 flex items-center gap-1.5 font-medium text-danger"><AlertTriangle className="size-3.5" /> QA Warnings</div>
          <ul className="space-y-0.5 text-foreground/80">
            {missing.map((t) => <li key={t}>• Missing placeholder <span className="token-chip">{t}</span></li>)}
            {over && <li>• Exceeds max UI length ({current.length}/{row.maxLen})</li>}
          </ul>
        </div>
      )}

      <Tabs defaultValue="tm" className="p-4">
        <TabsList className="h-8 bg-card">
          <TabsTrigger value="tm" className="h-6 text-xs">Translation Memory</TabsTrigger>
          <TabsTrigger value="mt" className="h-6 text-xs">AI / Machine Translation</TabsTrigger>
        </TabsList>
        <TabsContent value="tm" className="mt-3 space-y-2">
          {[{ pct: 94, src: "project-v1", text: row.langs[lang].value || row.source }, { pct: 78, src: "web-dashboard", text: (row.langs[lang].value || row.source).split(" ").slice(0, -1).join(" ") }].map((m) => (
            <div key={m.src} className="panel flex items-center gap-3 p-2.5">
              <div className={cn("grid size-10 shrink-0 place-items-center rounded font-mono text-xs font-semibold", m.pct > 90 ? "bg-success/15 text-success" : "bg-warning/15 text-warning")}>{m.pct}%</div>
              <div className="min-w-0 flex-1"><div className="truncate text-sm"><Tokenized text={m.text} /></div><div className="text-xs text-muted-foreground">match from {m.src}</div></div>
              <Button variant="ghost" size="sm" onClick={() => apply(m.text)} className="rounded border border-border px-2 py-1 text-xs hover:bg-accent">Use</Button>
            </div>
          ))}
        </TabsContent>
        <TabsContent value="mt" className="mt-3 space-y-2">
          {[{ eng: "DeepL", conf: "High", text: row.langs[lang].value || `${row.source}` }, { eng: "OpenAI GPT", conf: "Glossary-aware", text: (row.langs[lang].value || row.source) + (lang === "ja" ? "" : " ") }].map((m) => (
            <div key={m.eng} className="panel p-2.5">
              <div className="mb-1 flex items-center justify-between text-xs"><span className="flex items-center gap-1 font-medium text-ai"><Sparkles className="size-3" />{m.eng}</span><span className="text-muted-foreground">{m.conf}</span></div>
              <div className="text-sm"><Tokenized text={m.text.trim()} /></div>
              <div className="mt-2 flex justify-end"><Button variant="ghost" size="sm" onClick={() => apply(m.text.trim())} className="rounded bg-ai/20 px-2 py-1 text-xs font-medium text-ai hover:bg-ai/30">1-Click Apply</Button></div>
            </div>
          ))}
        </TabsContent>
      </Tabs>
    </div>
  );
}
