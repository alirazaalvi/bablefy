import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";
import { ALL_PERMISSIONS, TENANT, routerMock, seedBackend } from "@/test/helpers/route-fixtures";
import { SCREENS } from "@/test/helpers/screens";

vi.mock("@tanstack/react-router", async () =>
  (await import("@/test/helpers/route-fixtures")).routerMock(),
);
vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/team/team.functions", () => ({ sendInvitationEmailFn: vi.fn() }));
vi.mock("@/lib/projects/repo-sync.functions", () => ({
  saveRepoTokenFn: vi.fn(),
  testRepoConnectionFn: vi.fn(),
}));
vi.mock("@/lib/settings/settings.functions", () => ({
  saveProviderKeyFn: vi.fn(),
  saveSsoSecretFn: vi.fn(),
}));
vi.mock("@/lib/workflows/workflows.functions", () => ({ createTriggerFn: vi.fn() }));
vi.mock("@/lib/content/files.functions", () => ({ importFileFn: vi.fn(), exportFileFn: vi.fn() }));
vi.mock("@/lib/tenant", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant")>()),
  useTenant: () => ({
    tenants: [TENANT],
    current: TENANT,
    userId: "me",
    email: "olga@acme.com",
    isLoading: false,
    switchTenant: vi.fn(),
    createTenant: vi.fn(),
    can: () => true,
    hasPermission: (p: string) => ALL_PERMISSIONS.includes(p),
  }),
}));

// Smoke suite (repo-level): every screen renders real, backend-driven content with owner rights. Fast: no network, no database.
describe("screens render from backend data", () => {
  beforeEach(() => {
    supabaseMock.reset();
    localStorage.clear();
    seedBackend();
  });
  void routerMock;

  it.each(SCREENS)("$name", async ({ load, heading, name }) => {
    const { Route } = (await load()) as unknown as {
      Route: { options: { component: React.ComponentType } };
    };
    const Page = Route.options.component;
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Page />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeInTheDocument();
    // No screen may show sample constants from the original mocks.
    if (name !== "Help") {
      await screen.findAllByText(
        /mobile-app|Acme Corp|auth\.|Cart|Olga|Maria|Continuous Localization|Organization/,
        undefined,
        { timeout: 3000 },
      );
    }
    for (const sample of [
      "48,219",
      "mobile-app-v3",
      "Acme Pay",
      "Okta",
      "Lukas B.",
      "Camille D.",
      "gpt · glossary enforced",
    ])
      expect(document.body.textContent).not.toContain(sample);
  });
});
