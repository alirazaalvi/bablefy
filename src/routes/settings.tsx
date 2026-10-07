import { createFileRoute } from "@tanstack/react-router";
import { Switch } from "@/components/ui/switch";
import { PageHeader } from "@/components/tms/status";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Settings · Lokalize Enterprise" },
      { name: "description", content: "Tenant preferences, data residency and security controls." },
      { property: "og:title", content: "Settings · Lokalize Enterprise" },
      { property: "og:description", content: "Tenant preferences, data residency and security controls." },
    ],
  }),
  component: SettingsPage,
});

const ROWS = [
  { t: "Enforce SSO (SAML)", d: "Require Okta sign-in for all members", on: true },
  { t: "EU data residency", d: "Store strings and TM in EU-West only", on: true },
  { t: "Block MT for confidential projects", d: "Disables external engines on tagged projects", on: false },
  { t: "Require reviewer approval before sync", d: "Only approved strings ship to Production", on: true },
  { t: "Audit log export", d: "Stream events to your SIEM daily", on: false },
];

function SettingsPage() {
  return (
    <div>
      <PageHeader title="Settings" subtitle="Tenant preferences · Acme Corp" />
      <div className="max-w-3xl p-5">
        <div className="panel divide-y divide-border">
          {ROWS.map((r) => (
            <div key={r.t} className="flex items-center justify-between px-4 py-3"><div><div className="text-xs font-medium">{r.t}</div><div className="text-[11px] text-muted-foreground">{r.d}</div></div><Switch defaultChecked={r.on} /></div>
          ))}
        </div>
      </div>
    </div>
  );
}
