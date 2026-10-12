import { Link, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import { Bell, BookOpen, Bot, Box, Check, ChevronDown, ChevronsLeft, ChevronsRight, Globe2, LayoutDashboard, Plus, Search, Settings, Type, Users } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { useTenant } from "@/lib/tenant";
import { NewTenantDialog, TenantForm } from "@/components/tms/NewTenantDialog";
import { supabase } from "@/integrations/supabase/client";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const NAV = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/projects", label: "Projects", icon: Box },
  { to: "/strings", label: "Strings", icon: Type },
  { to: "/workflows", label: "AI Workflows", icon: Bot },
  { to: "/glossaries", label: "Glossaries & Memory", icon: BookOpen },
  { to: "/team", label: "Team & RBAC", icon: Users },
  { to: "/settings", label: "Settings", icon: Settings },
] as const;
const ENVS = ["Production", "Staging", "Dev"] as const;

export function AppShell({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const { tenants, current: tenant, switchTenant, email, isLoading } = useTenant();
  const [newOpen, setNewOpen] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  async function signOut() { await qc.cancelQueries(); qc.clear(); await supabase.auth.signOut(); navigate({ to: "/auth", replace: true }); }
  const [env, setEnv] = useState<(typeof ENVS)[number]>("Production");
  const path = useRouterState({ select: (s) => s.location.pathname });
  if (isLoading) return <div className="grid h-dvh place-items-center text-sm text-muted-foreground">Loading organizations…</div>;
  if (!tenant) return (
    <div className="grid min-h-dvh place-items-center bg-background px-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-8">
        <h1 className="text-2xl font-semibold">Create your organization</h1>
        <p className="mb-6 mt-1 text-sm text-muted-foreground">Projects, team members and translations live inside an organization. You can create or join more later.</p>
        <TenantForm />
        <button onClick={signOut} className="mt-4 text-sm text-muted-foreground">Sign out</button>
      </div>
    </div>
  );
  const initials = email.slice(0, 2).toUpperCase();
  return (
    <div className="workspace flex h-dvh w-full overflow-hidden bg-background text-foreground">
      <aside className={cn("flex shrink-0 flex-col border-r border-border bg-sidebar transition-[width] duration-200 motion-reduce:transition-none", collapsed ? "w-16" : "w-16 lg:w-60")}>
        <Link to="/" className="flex h-20 shrink-0 items-center gap-2.5 px-4 lg:px-5" title="Lokalize Enterprise">
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground"><Globe2 className="size-5" /></span>
          {!collapsed && <span className="hidden text-sm font-semibold lg:block">Lokalize <span className="block text-xs font-normal text-muted-foreground">Enterprise</span></span>}
        </Link>
        <nav className="flex flex-1 flex-col gap-1 px-2 pt-3 lg:px-3">
          {NAV.map((n, i) => {
            const active = n.to === "/" ? path === "/" : path.startsWith(n.to);
            return <div key={n.to}>
              {i === 5 && !collapsed && <div className="hidden px-3 pb-2 pt-6 text-xs font-semibold uppercase text-muted-foreground lg:block">Admin</div>}
              <Link to={n.to} title={n.label} className={cn("flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors", active ? "bg-sidebar-accent text-primary" : "text-sidebar-foreground hover:bg-card hover:text-foreground")}>
                <n.icon className="size-[18px] shrink-0" />{!collapsed && <span className="hidden lg:block">{n.label}</span>}
              </Link>
            </div>;
          })}
        </nav>
        {!collapsed && <div className="mx-4 mb-3 hidden rounded-lg border border-border bg-card p-4 lg:block">
          <div className="mb-2 flex justify-between text-xs font-medium text-muted-foreground"><span>MT credits</span><span className="text-primary">72%</span></div>
          <div className="h-1.5 rounded-full bg-secondary"><div className="h-1.5 w-[72%] rounded-full bg-primary" /></div>
          <div className="mt-2 text-xs text-muted-foreground">1.44M / 2M chars</div>
        </div>}
        <Button variant="ghost" onClick={() => setCollapsed(!collapsed)} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} className="mx-2 mb-4 text-muted-foreground">
          {collapsed ? <ChevronsRight /> : <><ChevronsLeft /><span className="hidden lg:inline">Collapse</span></>}
        </Button>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col bg-card">
        <header className="flex min-h-20 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 xl:px-8">
          <div className="flex items-center gap-3">
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" className="gap-2 bg-background shadow-none">
                <span className="grid size-5 place-items-center rounded bg-primary/10 text-xs text-primary">{tenant.name[0]}</span><span>{tenant.name}</span>
                <span className="hidden text-xs text-muted-foreground xl:inline">{tenant.region} · {tenant.role}</span><ChevronDown className="size-3.5" />
              </Button></DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                <DropdownMenuLabel>Organizations</DropdownMenuLabel>
                {tenants.map((t) => <DropdownMenuItem key={t.id} onClick={() => { switchTenant(t.id); toast.success(`Switched to ${t.name}`); }}>
                  <div className="flex-1"><div>{t.name}</div><div className="text-xs text-muted-foreground">{t.region} · {t.plan} · {t.role}</div></div>{t.id === tenant.id && <Check className="size-4 text-primary" />}
                </DropdownMenuItem>)}
                <DropdownMenuSeparator /><DropdownMenuItem onClick={() => setNewOpen(true)}><Plus className="size-4" /> New organization</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <div className="hidden items-center rounded-md bg-secondary p-1 md:flex" aria-label="Environment">
              {ENVS.map((e) => <Button key={e} variant="ghost" size="sm" aria-pressed={env === e} onClick={() => setEnv(e)} className={cn("h-7 px-2.5 text-xs", env === e ? "bg-card text-primary" : "text-muted-foreground")}>{e}</Button>)}
            </div>
          </div>
          <div className="flex items-center gap-2 xl:gap-3">
            <div className="hidden h-9 w-44 items-center gap-2 rounded-md bg-secondary px-3 xl:flex">
              <Search className="size-4 shrink-0 text-muted-foreground" /><input aria-label="Search keys, strings or projects" placeholder="Search keys..." className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
            </div>
            <Button onClick={() => toast("New key draft created")} className="shadow-none"><Plus /> <span className="hidden sm:inline">Add Key</span></Button>
            <Button variant="ghost" size="icon" aria-label="Notifications" title="Notifications" className="relative text-muted-foreground"><Bell /><span className="absolute right-2 top-2 size-1.5 rounded-full bg-danger" /></Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><button aria-label="Account menu" className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold text-muted-foreground">{initials}</button></DropdownMenuTrigger>
              <DropdownMenuContent align="end"><DropdownMenuLabel className="font-normal">{email}</DropdownMenuLabel><DropdownMenuSeparator /><DropdownMenuItem onClick={signOut}>Sign out</DropdownMenuItem></DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main key={tenant.id} className="min-h-0 min-w-0 flex-1 overflow-auto">{children}</main>
        <NewTenantDialog open={newOpen} onOpenChange={setNewOpen} />
      </div>
    </div>
  );
}
