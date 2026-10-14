import { vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

/**
 * Populated backend data for rendering every screen in smoke and accessibility tests.
 * Importing tests must mock "@tanstack/react-router", "@/integrations/supabase/client", "sonner" and "@/lib/tenant" first.
 */
export const TENANT = {
  id: "org1",
  name: "Acme Corp",
  region: "EU (Frankfurt)",
  plan: "Enterprise",
  role: "owner",
};

export const ALL_PERMISSIONS = [
  "billing.manage",
  "sso.manage",
  "org.manage",
  "projects.create",
  "projects.configure",
  "keys.manage",
  "translations.edit",
  "translations.approve",
  "translations.ai",
  "files.import",
  "files.export",
  "glossary.manage",
  "audit.read",
  "team.manage",
];

const cell = (id: string, status: string, value: string) => ({
  id,
  status,
  value,
  version: 1,
  outdated: false,
  author_id: null,
  updated_at: "2026-10-15T10:00:00Z",
});

export function seedBackend() {
  const m = supabaseMock;
  m.onTable("projects", () => [
    {
      id: "p1",
      name: "mobile-app",
      repo: "acme/mobile",
      description: "",
      format: "json",
      source_locale: "en-US",
      archived_at: null,
      org_id: "org1",
      created_at: "x",
    },
  ]);
  m.onRpc("project_stats", () => [
    { project_id: "p1", key_count: "120", locale_count: "2", progress: 64 },
  ]);
  m.onTable("project_locales", () => [
    { locale: "en-US", is_source: true },
    { locale: "es", is_source: false },
    { locale: "de", is_source: false },
  ]);
  m.onRpc("list_keys", () => [
    {
      key_id: "k1",
      name: "auth.login.button",
      source_text: "Sign in",
      max_length: 20,
      plural: false,
      tags: ["mobile"],
      context: "",
      updated_at: "2026-10-15T10:00:00Z",
      translations: {
        es: cell("t1", "approved", "Iniciar sesión"),
        de: cell("t2", "untranslated", ""),
      },
    },
    {
      key_id: "k2",
      name: "auth.welcome",
      source_text: "Welcome back, {name}!",
      max_length: null,
      plural: false,
      tags: [],
      context: "Greeting",
      updated_at: "2026-10-15T10:00:00Z",
      translations: {
        es: cell("t3", "review", "¡Bienvenido, {name}!"),
        de: cell("t4", "ai", "Willkommen, {name}!"),
      },
    },
  ]);
  m.onRpc("status_counts", () => [
    { status: "approved", n: "10" },
    { status: "review", n: "3" },
    { status: "untranslated", n: "5" },
  ]);
  m.onRpc("key_tags", () => [{ tag: "mobile" }]);
  m.onTable("glossary_terms", () => [
    {
      id: "g1",
      project_id: null,
      term: "Cart",
      part_of_speech: "noun",
      do_not_translate: false,
      notes: "Never 'basket'",
      glossary_term_translations: [{ locale: "es", translation: "Carrito" }],
    },
  ]);
  m.onRpc("tm_stats", () => [
    { segments: "1200", locales: "2", last_updated: "2026-10-14T10:00:00Z" },
  ]);
  m.onRpc("list_members", () => [
    {
      user_id: "me",
      display_name: "Olga Owner",
      email: "olga@acme.com",
      role: "owner",
      last_active_at: "2026-10-15T09:00:00Z",
      joined_at: "2026-01-01",
    },
    {
      user_id: "u2",
      display_name: "Maria S.",
      email: "maria@acme.com",
      role: "translator",
      last_active_at: null,
      joined_at: "2026-01-02",
    },
  ]);
  m.onTable("invitations", () => [
    {
      id: "i1",
      email: "new@acme.com",
      role: "reviewer",
      status: "pending",
      expires_at: "2099-01-01T00:00:00Z",
      created_at: "x",
    },
  ]);
  m.onTable("permissions", () =>
    ALL_PERMISSIONS.map((key) => ({ key, description: key.replace(/[._]/g, " ") })),
  );
  m.onTable("role_permissions", () => [
    { role: "translator", permission: "translations.edit", allowed: true },
  ]);
  m.onTable("language_assignments", () => [
    { id: "a1", project_id: "p1", user_id: "u2", source_locale: "en-US", target_locale: "es" },
  ]);
  m.onTable("organizations", (c) =>
    c.op === "select"
      ? {
          id: "org1",
          name: "Acme Corp",
          region: "EU (Frankfurt)",
          plan: "Enterprise",
          restrict_language_pairs: false,
        }
      : null,
  );
  m.onTable("workflows", (c) =>
    c.op === "select"
      ? { id: "wf1", name: "Continuous Localization", enabled: true, project_id: "p1" }
      : null,
  );
  m.onTable("workflow_steps", () =>
    ["extract", "pre_translate", "mt_llm", "qa", "review", "publish"].map((k, i) => ({
      id: `s${i}`,
      position: i + 1,
      kind: k,
      enabled: true,
      config: {},
    })),
  );
  m.onTable("workflow_runs", () => [
    {
      id: "r1",
      status: "succeeded",
      trigger: "manual",
      triggered_by: "me",
      retry_of: null,
      error: null,
      created_at: "2026-10-15T09:00:00Z",
      started_at: "2026-10-15T09:00:00Z",
      finished_at: "2026-10-15T09:00:03Z",
    },
  ]);
  m.onTable("workflow_run_steps", () => []);
  m.onTable("workflow_triggers", () => []);
  m.onRpc("resolve_provider", () => ({
    source: "platform",
    provider: "platform",
    model: "claude-sonnet-5-5",
  }));
  m.onRpc("usage_summary", () => [{ used: "7200", quota: 10000 }]);
  m.onTable("plan_limits", () => ({ mt_credits: 10000, members: 10, projects: 3 }));
  m.onTable("mt_settings", (c) =>
    c.op === "select" ? { default_model: "claude-sonnet-5-5" } : null,
  );
  m.onTable("provider_configs", () => []);
  m.onTable("sso_connections", () => null);
  m.onTable("api_keys", () => []);
  m.onTable("webhooks", () => []);
  m.onTable("audit_log", () => []);
  m.onTable("notifications", () => []);
  m.onRpc("dashboard_kpis", () => [
    { total_keys: "120", total_words: "1500", completion_pct: 64, pending_reviews: "3" },
  ]);
  m.onRpc("dashboard_completion", () => [
    { locale: "es", approved: "80", total: "120", pct: 67 },
    { locale: "de", approved: "60", total: "120", pct: 50 },
  ]);
  m.onRpc("dashboard_throughput", () => [
    { week_start: "2026-10-12", ai_words: "200", human_words: "100" },
  ]);
  m.onRpc("dashboard_activity", () => [
    {
      at: "2026-10-15T09:00:00Z",
      actor_name: "Maria",
      action: "approved",
      target: "auth.login.button",
      detail: "es",
    },
  ]);
  m.onTable("profiles", () => [{ display_name: "Olga" }]);
}

/** Router mock shared by screen-level tests. */
export function routerMock() {
  return {
    createFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useSearch: () => ({}),
      useParams: () => ({ projectId: "p1" }),
      useRouteContext: () => ({ user: { id: "me", email: "olga@acme.com" } }),
    }),
    Link: ({
      children,
      to,
      ...rest
    }: { children: React.ReactNode; to: string } & Record<string, unknown>) => (
      <a
        href={to}
        {...(Object.fromEntries(
          Object.entries(rest).filter(([k]) =>
            ["className", "aria-label", "aria-current", "title"].includes(k),
          ),
        ) as object)}
      >
        {children}
      </a>
    ),
    useNavigate: () => vi.fn(),
    useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) =>
      select({ location: { pathname: "/" } }),
    redirect: vi.fn(),
    Outlet: () => null,
  };
}
