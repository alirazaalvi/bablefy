import { createFileRoute } from "@tanstack/react-router";
import { Switch } from "@/components/ui/switch";
import { PageHeader } from "@/components/tms/status";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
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
      <div className="max-w-4xl p-5 lg:p-8">
        <div className="panel divide-y divide-border">
          {ROWS.map((r) => (
            <div key={r.t} className="flex items-center justify-between gap-6 px-5 py-5"><div><div className="text-xs font-medium">{r.t}</div><div className="text-xs text-muted-foreground">{r.d}</div></div><Switch aria-label={r.t} defaultChecked={r.on} /></div>
          ))}
        </div>
      </div>
    </div>
  );
}
