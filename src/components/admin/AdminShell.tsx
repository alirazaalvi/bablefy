import { Link, useRouterState } from "@tanstack/react-router";
import {
  Activity,
  ArrowLeft,
  Building2,
  ClipboardList,
  Gauge,
  LifeBuoy,
  Rocket,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/admin", label: "Overview", icon: Gauge, exact: true },
  { to: "/admin/tenants", label: "Tenants", icon: Building2 },
  { to: "/admin/users", label: "Users", icon: Users },
  { to: "/admin/onboarding", label: "Onboarding", icon: Rocket },
  { to: "/admin/issues", label: "Issues", icon: LifeBuoy },
  { to: "/admin/plans", label: "Plans", icon: SlidersHorizontal },
  { to: "/admin/audit", label: "Audit log", icon: ClipboardList },
] as const;

/** Chrome for the platform admin area: same visual language as the workspace, separate navigation. */
export function AdminShell({ email, children }: { email: string; children: React.ReactNode }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  return (
    <div className="workspace flex h-dvh w-full overflow-hidden bg-background text-foreground">
      <aside className="flex w-16 shrink-0 flex-col border-r border-border bg-sidebar lg:w-60">
        <Link
          to="/admin"
          className="flex h-20 shrink-0 items-center gap-2.5 px-4 lg:px-5"
          title="Bablefy platform admin"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground">
            <ShieldCheck className="size-5" />
          </span>
          <span className="hidden text-sm font-semibold lg:block">
            Bablefy
            <span className="block text-xs font-normal text-muted-foreground">Platform admin</span>
          </span>
        </Link>
        <nav aria-label="Admin" className="flex flex-1 flex-col gap-1 px-2 pt-3 lg:px-3">
          {NAV.map((n) => {
            const active = "exact" in n && n.exact ? path === n.to : path.startsWith(n.to);
            return (
              <Link
                key={n.to}
                to={n.to}
                title={n.label}
                aria-label={n.label}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors",
                  active
                    ? "bg-sidebar-accent text-primary"
                    : "text-sidebar-foreground hover:bg-card hover:text-foreground",
                )}
              >
                <n.icon className="size-[18px] shrink-0" aria-hidden />
                <span className="hidden lg:block">{n.label}</span>
              </Link>
            );
          })}
        </nav>
        <Link
          to="/"
          className="mx-2 mb-4 flex min-h-11 items-center gap-3 rounded-md px-3 text-sm text-muted-foreground hover:bg-card hover:text-foreground"
        >
          <ArrowLeft className="size-[18px]" aria-hidden />
          <span className="hidden lg:block">Back to app</span>
        </Link>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col bg-card">
        <header className="flex min-h-20 shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3 xl:px-8">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Activity className="size-4" aria-hidden /> Signed in as platform administrator
          </div>
          <span className="rounded-full bg-secondary px-3 py-1.5 text-xs font-medium text-muted-foreground">
            {email}
          </span>
        </header>
        <main
          tabIndex={0}
          className="min-h-0 min-w-0 flex-1 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
