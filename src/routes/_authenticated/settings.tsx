import { createFileRoute } from "@tanstack/react-router";
import { useRef } from "react";
import { EnvironmentsPanel } from "@/lib/settings/EnvironmentsPanel";
import { SettingsIndex } from "@/lib/settings/SettingsIndex";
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
      {
        name: "description",
        content: "Tenant preferences, storage location and security controls.",
      },
      { property: "og:title", content: "Settings · Bablefy Enterprise" },
      {
        property: "og:description",
        content: "Tenant preferences, storage location and security controls.",
      },
    ],
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const { current } = useTenant();
  const sections = useRef<HTMLDivElement>(null);
  return (
    <div>
      <PageHeader title="Settings" subtitle={`Tenant preferences · ${current!.name}`} />
      <div className="flex gap-10 p-5 lg:p-8">
        <div ref={sections} className="min-w-0 max-w-4xl flex-1 [&>section]:scroll-mt-4">
          <TwoFactorSection />
          <OrganizationSection />
          <EnvironmentsPanel />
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
        <SettingsIndex container={sections} />
      </div>
    </div>
  );
}
