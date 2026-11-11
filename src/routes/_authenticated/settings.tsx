import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/tms/status";
import { useTenant } from "@/lib/tenant";
import {
  ApiKeysSection,
  AuditSection,
  LanguageRoutingSection,
  ModelRoutingSection,
  OrganizationSection,
  PlanUsageSection,
  QaRulesSection,
  ProvidersSection,
  SsoSection,
  TwoFactorSection,
  WebhooksSection,
} from "@/lib/settings/SettingsPanels";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Settings · Bablefy Enterprise" },
      { name: "description", content: "Tenant preferences, data residency and security controls." },
      { property: "og:title", content: "Settings · Bablefy Enterprise" },
      {
        property: "og:description",
        content: "Tenant preferences, data residency and security controls.",
      },
    ],
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const { current } = useTenant();
  return (
    <div>
      <PageHeader title="Settings" subtitle={`Tenant preferences · ${current!.name}`} />
      <div className="max-w-4xl p-5 lg:p-8">
        <TwoFactorSection />
        <OrganizationSection />
        <PlanUsageSection />
        <SsoSection />
        <ProvidersSection />
        <LanguageRoutingSection />
        <ModelRoutingSection />
        <ApiKeysSection />
        <QaRulesSection />
        <WebhooksSection />
        <AuditSection />
      </div>
    </div>
  );
}
