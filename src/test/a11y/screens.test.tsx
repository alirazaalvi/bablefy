import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";
import { ALL_PERMISSIONS, TENANT, seedBackend } from "@/test/helpers/route-fixtures";
import { SCREENS } from "@/test/helpers/screens";
import { seriousViolations } from "@/test/a11y/axe";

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
vi.mock("@/lib/auth/flows", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/flows")>()),
  lookupSso: vi.fn(async () => null),
}));
vi.mock("@/integrations/lovable", () => ({ lovable: { auth: { signInWithOAuth: vi.fn() } } }));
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

const mount = (Page: React.ComponentType) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Page />
    </QueryClientProvider>,
  );

// Covers UX-2: no serious or critical accessibility violations on any route.
describe("accessibility (axe)", () => {
  beforeEach(() => {
    supabaseMock.reset();
    localStorage.clear();
    seedBackend();
    supabaseMock.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
  });

  it.each(SCREENS)("$name has no serious or critical violations", async ({ load, heading }) => {
    const { Route } = (await load()) as unknown as {
      Route: { options: { component: React.ComponentType } };
    };
    const { container } = mount(Route.options.component);
    await screen.findByRole("heading", { level: 1, name: heading });
    await new Promise((r) => setTimeout(r, 300));
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("the application shell has none", async () => {
    const { AppShell } = await import("@/components/tms/AppShell");
    const { container } = mount(() => (
      <AppShell>
        <h1>Page</h1>
      </AppShell>
    ));
    await screen.findByRole("navigation", { name: "Main" });
    expect(await seriousViolations(container)).toEqual([]);
  });

  it.each([
    ["Sign in", () => import("@/routes/auth")],
    ["Reset password", () => import("@/routes/reset-password")],
    ["Accept invitation", () => import("@/routes/accept-invite")],
  ] as const)("%s has none", async (_n, load) => {
    const { Route } = (await load()) as unknown as {
      Route: { options: { component: React.ComponentType } };
    };
    const { container } = mount(Route.options.component);
    await new Promise((r) => setTimeout(r, 200));
    expect(await seriousViolations(container)).toEqual([]);
  });
});
