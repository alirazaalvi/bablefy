import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, Pill } from "@/components/tms/status";

export const Route = createFileRoute("/_authenticated/glossaries")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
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
      <div className="grid gap-6 p-5 lg:p-8">
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {[["TM segments", "412,880"], ["100% matches (30d)", "18.2%"], ["Fuzzy 75–99%", "31.4%"], ["Est. cost saved", "€48,200"]].map(([l, v]) => (
            <div key={l} className="panel p-5"><div className="text-xs uppercase  text-muted-foreground">{l}</div><div className="mt-1 font-mono text-xl">{v}</div></div>
          ))}
        </div>
        <div className="panel overflow-x-auto">
          <table className="w-full min-w-[700px] text-sm">
            <thead><tr className="border-b border-border bg-muted/50 text-left text-xs uppercase  text-muted-foreground">{["EN", "ES", "DE", "JA", "Rule"].map((h) => <th key={h} className="px-4 py-4 font-medium">{h}</th>)}</tr></thead>
            <tbody>{TERMS.map((t) => (
              <tr key={t.en} className="border-t border-border/60"><td className="px-4 py-4 font-medium">{t.en}</td><td className="px-4 py-4">{t.es}</td><td className="px-4 py-4">{t.de}</td><td className="px-4 py-4">{t.ja}</td><td className="px-4 py-4">{t.note && <Pill>{t.note}</Pill>}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
