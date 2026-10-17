import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { AdminShell } from "@/components/admin/AdminShell";
import { adminGet, AdminApiError } from "@/lib/admin/api";

// Platform administration. Client-rendered; the server enforces access on every API call, this guard only
// keeps non-admins from seeing an empty shell.
export const Route = createFileRoute("/admin")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Platform admin · Bablefy" }, { name: "robots", content: "noindex" }],
  }),
  beforeLoad: async ({ location }) => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user)
      throw redirect({
        to: "/auth",
        search: { redirect: location.pathname + (location.searchStr ?? "") },
      });
    try {
      await adminGet("/me");
    } catch (e) {
      if (e instanceof AdminApiError && (e.status === 403 || e.status === 401))
        throw redirect({ to: "/" });
      throw e;
    }
    return { adminEmail: data.user.email ?? "" };
  },
  component: AdminLayout,
});

function AdminLayout() {
  const { adminEmail } = Route.useRouteContext();
  return (
    <AdminShell email={adminEmail}>
      <Outlet />
    </AdminShell>
  );
}
