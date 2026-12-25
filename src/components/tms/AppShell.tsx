import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import {
  BookOpen,
  Bot,
  Box,
  Check,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Globe2,
  LayoutDashboard,
  ListChecks,
  BarChart3,
  Plus,
  Settings,
  SlidersHorizontal,
  Type,
  Users,
  Activity,
  ClipboardCheck,
  ScanSearch,
  CircleHelp,
  Sparkles,
  X,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { useTenant } from "@/lib/tenant";
import { NewTenantDialog } from "@/components/tms/NewTenantDialog";
import { AddKeyDialog } from "@/components/tms/editor/AddKeyDialog";
import { DataState } from "@/components/tms/DataState";
import { CreditsMeter } from "@/components/tms/shell/CreditsMeter";
import { NotificationsMenu } from "@/components/tms/shell/NotificationsMenu";
import { SearchBox } from "@/components/tms/shell/SearchBox";
import { ThemeSwitcher } from "@/components/tms/shell/ThemeSwitcher";
import { ProfileDialog } from "@/lib/auth/ProfileDialog";
import { signOutEverywhere } from "@/lib/auth/session";
import { resendConfirmation } from "@/lib/auth/flows";
import { useEnvironment } from "@/lib/projects/environment";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { guideForPath } from "@/lib/help/guides";
import { toast } from "sonner";

const NAV = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, admin: false },
  { to: "/projects", label: "Projects", icon: Box, admin: false },
  { to: "/strings", label: "Strings", icon: Type, admin: false },
  { to: "/tasks", label: "Tasks", icon: ListChecks, admin: false },
  { to: "/review", label: "Review queue", icon: ClipboardCheck, admin: false },
  { to: "/assistant", label: "Assistant", icon: Sparkles, admin: false },
  { to: "/activity", label: "Activity", icon: Activity, admin: false },
  { to: "/reports", label: "Reports", icon: BarChart3, admin: false },
  { to: "/workflows", label: "AI Workflows", icon: Bot, admin: false },
  { to: "/glossaries", label: "Glossaries & Memory", icon: BookOpen, admin: false },
  { to: "/help", label: "Help", icon: CircleHelp, admin: false },
  { to: "/experience-reports", label: "Experience reports", icon: ScanSearch, admin: true },
  { to: "/team", label: "Team & RBAC", icon: Users, admin: true },
  { to: "/settings", label: "Settings", icon: Settings, admin: true },
] as const;

/** Workspace chrome: role-aware navigation, organization/environment switchers, search, notifications and account menu (UX-4, UX-5). */
export function AppShell({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const {
    tenants,
    current: tenant,
    switchTenant,
    email,
    can,
    hasPermission,
    isPlatformAdmin,
    emailVerified,
  } = useTenant();
  const [newOpen, setNewOpen] = useState(false);
  const [addKey, setAddKey] = useState(false);
  const [profile, setProfile] = useState(false);
  // The reminder can be put away for this visit; it returns next time until the address is confirmed.
  const [bannerHidden, setBannerHidden] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { env, setEnv, environments } = useEnvironment();
  // Shown latest stage first, as in "Production, Staging, Dev".
  const stages = [...environments].reverse();
  const path = useRouterState({ select: (s) => s.location.pathname });
  async function signOut() {
    await signOutEverywhere(qc);
    navigate({ to: "/auth", replace: true });
  }
  if (!tenant) return null;
  const isAdmin = can(["owner", "admin"]);
  const nav = NAV.filter((n) => !n.admin || isAdmin);
  const firstAdmin = nav.findIndex((n) => n.admin);
  const forbidden =
    !isAdmin && NAV.some((n) => n.admin && (path === n.to || path.startsWith(`${n.to}/`)));
  const initials = email.slice(0, 2).toUpperCase();
  return (
    <div className="workspace flex h-dvh w-full overflow-hidden bg-background text-foreground">
      <aside
        className={cn(
          "flex shrink-0 flex-col border-r border-border bg-sidebar transition-[width] duration-200 motion-reduce:transition-none",
          collapsed ? "w-16" : "w-16 lg:w-60",
        )}
      >
        <Link
          to="/"
          className="flex h-20 shrink-0 items-center gap-2.5 px-4 lg:px-5"
          title="Bablefy Enterprise"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground">
            <Globe2 className="size-5" />
          </span>
          {!collapsed && (
            <span className="hidden text-sm font-semibold lg:block">
              Bablefy{" "}
              <span className="block text-xs font-normal text-muted-foreground">Enterprise</span>
            </span>
          )}
        </Link>
        <nav
          aria-label="Main"
          className="flex flex-1 flex-col gap-1 overflow-y-auto px-2 pt-3 lg:px-3"
        >
          {nav.map((n, i) => {
            const active = n.to === "/" ? path === "/" : path.startsWith(n.to);
            return (
              <div key={n.to}>
                {i === firstAdmin && !collapsed && (
                  <div className="hidden px-3 pb-2 pt-6 text-xs font-semibold uppercase text-muted-foreground lg:block">
                    Admin
                  </div>
                )}
                <Link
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
                  {!collapsed && <span className="hidden lg:block">{n.label}</span>}
                </Link>
              </div>
            );
          })}
        </nav>
        {!collapsed && <CreditsMeter />}
        <Button
          variant="ghost"
          onClick={() => setCollapsed(!collapsed)}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="mx-2 mb-4 text-muted-foreground"
        >
          {collapsed ? (
            <ChevronsRight />
          ) : (
            <>
              <ChevronsLeft />
              <span className="hidden lg:inline">Collapse</span>
            </>
          )}
        </Button>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col bg-card">
        {emailVerified === false && !bannerHidden && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 border-b border-warning/30 bg-warning/10 px-4 py-2 text-sm xl:px-8"
          >
            <span className="min-w-0 flex-1">
              <span className="sm:hidden">Please confirm your email address.</span>
              <span className="hidden sm:inline">
                Confirm your email address ({email}) to accept invitations and keep your account
                recoverable.
              </span>
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  const r = await resendConfirmation(email);
                  if (r.ok) toast.success("Verification email sent");
                  else toast.error(r.message);
                }}
              >
                Resend<span className="hidden sm:inline">email</span>
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Hide this reminder"
                title="Hide until your next visit"
                onClick={() => setBannerHidden(true)}
                className="size-8"
              >
                <X className="size-4" />
              </Button>
            </div>
          </div>
        )}
        <header className="flex min-h-20 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 xl:px-8">
          <div className="flex items-center gap-3">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="gap-2 bg-background shadow-none">
                  <span className="grid size-5 place-items-center rounded bg-primary/10 text-xs text-primary">
                    {tenant.name[0]}
                  </span>
                  <span>{tenant.name}</span>
                  <span className="hidden text-xs text-muted-foreground xl:inline">
                    {tenant.region} · {tenant.role}
                  </span>
                  <ChevronDown className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                <DropdownMenuLabel>Organizations</DropdownMenuLabel>
                {tenants.map((t) => (
                  <DropdownMenuItem
                    key={t.id}
                    onClick={() => {
                      switchTenant(t.id);
                      toast.success(`Switched to ${t.name}`);
                    }}
                  >
                    <div className="flex-1">
                      <div>{t.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {t.region} · {t.plan} · {t.role}
                      </div>
                    </div>
                    {t.id === tenant.id && (
                      <Check className="size-4 text-primary" aria-label="Current organization" />
                    )}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setNewOpen(true)}>
                  <Plus className="size-4" /> New organization
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {stages.length > 4 ? (
              <select
                aria-label="Environment"
                value={env}
                onChange={(e) => setEnv(e.target.value)}
                className="hidden h-9 max-w-44 rounded-md border border-border bg-background px-2 text-xs md:block"
              >
                {stages.map((e) => (
                  <option key={e.key} value={e.key}>
                    {e.name}
                  </option>
                ))}
              </select>
            ) : (
              <div
                role="group"
                className="hidden items-center rounded-md bg-secondary p-1 md:flex"
                aria-label="Environment"
              >
                {stages.map((e) => (
                  <Button
                    key={e.key}
                    variant="ghost"
                    size="sm"
                    aria-pressed={env === e.key}
                    onClick={() => setEnv(e.key)}
                    className={cn(
                      "h-7 max-w-32 truncate px-2.5 text-xs",
                      env === e.key ? "bg-card text-primary" : "text-muted-foreground",
                    )}
                  >
                    {e.name}
                  </Button>
                ))}
              </div>
            )}
            {hasPermission("projects.configure") && (
              <Link
                to="/settings"
                hash="environments"
                aria-label="Manage environments"
                title="Manage environments"
                className="hidden size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground md:grid"
              >
                <SlidersHorizontal className="size-4" />
              </Link>
            )}
          </div>
          <div className="flex items-center gap-2 xl:gap-3">
            <SearchBox />
            <Button asChild variant="ghost" size="sm">
              <a
                href={`/help?guide=${encodeURIComponent(guideForPath(path))}`}
                aria-label="Help for this page"
              >
                <CircleHelp /> <span className="hidden sm:inline">Help</span>
              </a>
            </Button>
            {hasPermission("keys.manage") && (
              <Button onClick={() => setAddKey(true)} className="shadow-none">
                <Plus /> <span className="hidden sm:inline">Add Key</span>
              </Button>
            )}
            <ThemeSwitcher />
            <NotificationsMenu />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  aria-label="Account menu"
                  className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold text-muted-foreground"
                >
                  {initials}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel className="font-normal">{email}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setProfile(true)}>Profile</DropdownMenuItem>
                {isPlatformAdmin && (
                  <DropdownMenuItem asChild>
                    <Link to="/admin">Platform admin</Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={signOut}>Sign out</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main
          key={tenant.id}
          tabIndex={0}
          className="min-h-0 min-w-0 flex-1 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {forbidden ? (
            <div className="p-5 lg:p-8">
              <DataState
                isEmpty
                emptyTitle="You don't have access to this page"
                emptyDescription="Only organization owners and admins can open it. Ask an owner if you need access."
              >
                {null}
              </DataState>
            </div>
          ) : (
            children
          )}
        </main>
        <NewTenantDialog open={newOpen} onOpenChange={setNewOpen} />
        <AddKeyDialog open={addKey} onOpenChange={setAddKey} />
        <ProfileDialog open={profile} onOpenChange={setProfile} />
      </div>
    </div>
  );
}
