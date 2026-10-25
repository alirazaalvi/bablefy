import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { TenantGate, TenantProvider } from "@/lib/tenant";
import { FirstRunOrganization } from "@/components/tms/NewTenantDialog";
import { signOutEverywhere } from "@/lib/auth/session";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@/components/tms/AppShell";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user)
      throw redirect({
        to: "/auth",
        search: { redirect: location.pathname + (location.searchStr ?? "") },
      });
    return {
      user: {
        id: data.user.id,
        email: data.user.email ?? "",
        isPlatformAdmin: !!data.user.app_metadata?.["is_platform_admin"],
        emailVerified: !!data.user.email_confirmed_at,
      },
    };
  },
  component: Layout,
});

function Layout() {
  const { user } = Route.useRouteContext();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const signOut = async () => {
    await signOutEverywhere(qc);
    navigate({ to: "/auth", replace: true });
  };
  return (
    <TenantProvider
      userId={user.id}
      email={user.email}
      isPlatformAdmin={user.isPlatformAdmin}
      emailVerified={user.emailVerified}
    >
      <TenantGate fallback={<FirstRunOrganization onSignOut={signOut} />}>
        <AppShell>
          <Outlet />
        </AppShell>
      </TenantGate>
    </TenantProvider>
  );
}
