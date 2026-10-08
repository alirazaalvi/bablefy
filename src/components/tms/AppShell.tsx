import { Link, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import {
  Bell, BookOpen, Bot, Box, Check, ChevronDown, ChevronsLeft, ChevronsRight, Globe2, LayoutDashboard, Plus, Search, Settings, Type, Users,
} from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TENANTS } from "@/lib/tms-data";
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
  const [tenant, setTenant] = useState(TENANTS[0]!);
  const [env, setEnv] = useState<(typeof ENVS)[number]>("Production");
  const path = useRouterState({ select: (s) => s.location.pathname });

  return (
    <div className="flex h-screen w-full flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-sidebar px-3">
        <div className="flex items-center gap-2 pr-2">
          <div className="grid size-6 place-items-center rounded bg-primary text-primary-foreground"><Globe2 className="size-3.5" /></div>
          <span className="text-sm font-semibold tracking-tight">Lokalize<span className="text-muted-foreground font-normal"> Enterprise</span></span>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-2 rounded border border-border bg-card px-2 py-1 text-xs hover:bg-accent">
            <span className="grid size-4 place-items-center rounded-sm bg-secondary text-[9px] font-bold">{tenant.name[0]}</span>
            <span className="font-medium">{tenant.name}</span>
            <span className="rounded bg-primary/15 px-1 text-[10px] font-medium text-primary">{tenant.region}</span>
            <ChevronDown className="size-3 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            <DropdownMenuLabel className="text-[11px] uppercase tracking-wider text-muted-foreground">Client workspaces</DropdownMenuLabel>
            {TENANTS.map((t) => (
              <DropdownMenuItem key={t.name} onClick={() => { setTenant(t); toast.success(`Switched to ${t.name}`); }} className="text-xs">
                <span className="grid size-5 place-items-center rounded-sm bg-secondary text-[10px] font-bold">{t.name[0]}</span>
                <div className="flex-1"><div className="font-medium">{t.name}</div><div className="text-[10px] text-muted-foreground">{t.region} · {t.plan}</div></div>
                {t.name === tenant.name && <Check className="size-3.5 text-primary" />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-xs"><Plus className="size-3.5" /> New workspace</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="flex rounded border border-border bg-card p-0.5 text-[11px]">
          {ENVS.map((e) => (
            <button key={e} onClick={() => setEnv(e)}
              className={cn("rounded-sm px-2 py-0.5 transition-colors", env === e ? (e === "Production" ? "bg-success/15 text-success" : e === "Staging" ? "bg-warning/15 text-warning" : "bg-ai/15 text-ai") : "text-muted-foreground hover:text-foreground")}>
              {e}
            </button>
          ))}
        </div>
        <div className="mx-auto flex w-full max-w-md items-center gap-2 rounded border border-border bg-card px-2.5 py-1.5 text-xs text-muted-foreground">
          <Search className="size-3.5" />
          <input placeholder="Search keys, strings, or projects..." className="flex-1 bg-transparent outline-none placeholder:text-muted-foreground" />
          <kbd className="rounded border border-border bg-secondary px-1 font-mono text-[10px]">⌘K</kbd>
        </div>
        <button onClick={() => toast("New key draft created")} className="flex items-center gap-1 rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:opacity-90">
          <Plus className="size-3.5" /> Add Key
        </button>
        <button className="relative rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground">
          <Bell className="size-4" /><span className="absolute right-1 top-1 size-1.5 rounded-full bg-danger" />
        </button>
        <div className="flex items-center gap-2 border-l border-border pl-3">
          <div className="grid size-7 place-items-center rounded-full bg-ai/25 text-[11px] font-semibold text-ai">JD</div>
          <div className="leading-tight">
            <div className="text-xs font-medium">Jordan Diaz</div>
            <div className="text-[10px] text-primary">Tenant Admin</div>
          </div>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className={cn("flex shrink-0 flex-col border-r border-border bg-sidebar transition-[width] duration-200", collapsed ? "w-12" : "w-52")}>
          <nav className="flex flex-1 flex-col gap-0.5 p-2">
            {NAV.map((n) => {
              const active = n.to === "/" ? path === "/" : path.startsWith(n.to);
              return (
                <Link key={n.to} to={n.to} title={n.label}
                  className={cn("flex items-center gap-2.5 rounded px-2 py-1.5 text-xs transition-colors",
                    active ? "bg-sidebar-accent text-foreground shadow-[inset_2px_0_0_var(--primary)]" : "text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-foreground")}>
                  <n.icon className={cn("size-4 shrink-0", active && "text-primary")} />
                  {!collapsed && <span className="truncate">{n.label}</span>}
                </Link>
              );
            })}
          </nav>
          {!collapsed && (
            <div className="m-2 rounded border border-border bg-card p-2.5 text-[11px]">
              <div className="mb-1 flex justify-between text-muted-foreground"><span>MT credits</span><span>72%</span></div>
              <div className="h-1 rounded bg-secondary"><div className="h-1 w-[72%] rounded bg-ai" /></div>
              <div className="mt-1 text-muted-foreground">1.44M / 2M chars</div>
            </div>
          )}
          <button onClick={() => setCollapsed(!collapsed)} className="m-2 flex items-center justify-center gap-2 rounded p-1.5 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
            {collapsed ? <ChevronsRight className="size-4" /> : <><ChevronsLeft className="size-4" /> Collapse</>}
          </button>
        </aside>
        <main className="min-w-0 flex-1 overflow-auto">{children}</main>
      </div>
    </div>
  );
}
