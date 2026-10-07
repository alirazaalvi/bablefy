import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, Pill } from "@/components/tms/status";

export const Route = createFileRoute("/glossaries")({
  head: () => ({
    meta: [
      { title: "Glossaries & Memory · Lokalize Enterprise" },
      { name: "description", content: "Termbase entries and translation memory statistics." },
      { property: "og:title", content: "Glossaries & Memory · Lokalize Enterprise" },
      { property: "og:description", content: "Termbase entries and translation memory statistics." },
    ],
  }),
  component: Glossaries,
});

const TERMS = [
  { en: "Cart", es: "Carrito", de: "Warenkorb", ja: "カート", note: "Never 'basket'" },
  { en: "Sign in", es: "Iniciar sesión", de: "Anmelden", ja: "サインイン", note: "Not 'log in'" },
  { en: "Acme Pay", es: "Acme Pay", de: "Acme Pay", ja: "Acme Pay", note: "Do not translate" },
  { en: "Checkout", es: "Pagar", de: "Kasse", ja: "お会計", note: "" },
  { en: "Workspace", es: "Espacio de trabajo", de: "Arbeitsbereich", ja: "ワークスペース", note: "" },
];

function Glossaries() {
  return (
    <div>
      <PageHeader title="Glossaries & Memory" subtitle="1 termbase · 412,880 TM segments" />
      <div className="grid gap-3 p-5">
        <div className="grid grid-cols-4 gap-3">
          {[["TM segments", "412,880"], ["100% matches (30d)", "18.2%"], ["Fuzzy 75–99%", "31.4%"], ["Est. cost saved", "€48,200"]].map(([l, v]) => (
            <div key={l} className="panel p-3"><div className="text-[11px] uppercase tracking-wider text-muted-foreground">{l}</div><div className="mt-1 font-mono text-xl">{v}</div></div>
          ))}
        </div>
        <div className="panel overflow-hidden">
          <table className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/50 text-left text-[10px] uppercase tracking-wider text-muted-foreground">{["EN", "ES", "DE", "JA", "Rule"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
            <tbody>{TERMS.map((t) => (
              <tr key={t.en} className="border-t border-border/60"><td className="px-3 py-2 font-medium">{t.en}</td><td className="px-3 py-2">{t.es}</td><td className="px-3 py-2">{t.de}</td><td className="px-3 py-2">{t.ja}</td><td className="px-3 py-2">{t.note && <Pill>{t.note}</Pill>}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
