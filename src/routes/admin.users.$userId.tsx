import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { DataState } from "@/components/tms/DataState";
import { PageHeader, Pill } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Section } from "@/components/admin/parts";
import { adminGet, adminPost, type UserDetail } from "@/lib/admin/api";
import { errorMessage } from "@/lib/errors";
import { relativeTime } from "@/lib/team/format";

export const Route = createFileRoute("/admin/users/$userId")({ component: UserPage });

function UserPage() {
  const { userId } = Route.useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ["admin", "user", userId],
    queryFn: () => adminGet<UserDetail>(`/users/${userId}`),
  });
  const u = q.data;
  const [dialog, setDialog] = useState<"disable" | "delete" | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["admin", "user", userId] });
    void qc.invalidateQueries({ queryKey: ["admin", "users"] });
  };
  const act = useMutation({
    mutationFn: async (a: { path: string; body?: unknown; done: string }) => {
      const r = await adminPost<{ sent?: boolean }>(`/users/${userId}${a.path}`, a.body);
      return a.path === "/reset-password" && r.sent === false
        ? "Reset requested, but no email provider is configured so nothing was sent"
        : a.done;
    },
    onSuccess: (done) => {
      toast.success(done);
      setDialog(null);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (confirm: string) => adminPost(`/users/${userId}/delete`, { confirm }),
    onSuccess: () => {
      toast.success("User deleted");
      void qc.invalidateQueries({ queryKey: ["admin"] });
      navigate({ to: "/admin/users" });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div>
      <PageHeader
        title={u?.email ?? "User"}
        subtitle={
          u
            ? `Joined ${relativeTime(u.created_at)} · last sign-in ${relativeTime(u.last_sign_in_at)}`
            : undefined
        }
        actions={
          <Link to="/admin/users" className="text-xs text-primary">
            All users
          </Link>
        }
      />
      <div className="grid gap-6 p-5 lg:p-8">
        <DataState
          isLoading={q.isLoading}
          error={q.error as Error | null}
          onRetry={() => q.refetch()}
        >
          {u && (
            <>
              {u.disabled_at && (
                <div role="alert" className="panel border-danger/40 bg-danger/5 p-4 text-sm">
                  Disabled {relativeTime(u.disabled_at)}
                  {u.disabled_reason ? ` — ${u.disabled_reason}` : ""}. This person cannot sign in.
                </div>
              )}
              <Section
                title="Support actions"
                hint="Every action is recorded in the platform audit log"
              >
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    disabled={act.isPending}
                    onClick={() =>
                      act.mutate({ path: "/reset-password", done: "Password reset email sent" })
                    }
                  >
                    Send password reset email
                  </Button>
                  <Button
                    variant="outline"
                    disabled={act.isPending}
                    onClick={() =>
                      act.mutate({ path: "/revoke-sessions", done: "All sessions signed out" })
                    }
                  >
                    Sign out everywhere
                  </Button>
                  <Button
                    variant="outline"
                    disabled={act.isPending}
                    onClick={() =>
                      act.mutate({ path: "/reset-mfa", done: "Two-factor authentication removed" })
                    }
                  >
                    Reset two-factor
                  </Button>
                  {u.disabled_at ? (
                    <Button
                      variant="outline"
                      disabled={act.isPending}
                      onClick={() => act.mutate({ path: "/enable", done: "Account enabled" })}
                    >
                      Enable account
                    </Button>
                  ) : (
                    <Button variant="outline" onClick={() => setDialog("disable")}>
                      Disable account
                    </Button>
                  )}
                  <Button variant="destructive" onClick={() => setDialog("delete")}>
                    Delete user…
                  </Button>
                </div>
              </Section>
              <div className="grid gap-6 xl:grid-cols-2">
                <Section title={`Organizations (${u.memberships.length})`}>
                  {u.memberships.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Not a member of any organization
                    </p>
                  ) : (
                    <ul className="space-y-2 text-sm">
                      {u.memberships.map((m) => (
                        <li key={m.org_id} className="flex justify-between gap-3">
                          <Link
                            to="/admin/tenants/$orgId"
                            params={{ orgId: m.org_id }}
                            className="text-primary"
                          >
                            {m.name}
                          </Link>
                          <span className="text-muted-foreground">
                            {m.role} · {m.plan}
                            {m.suspended_at && (
                              <Pill className="ml-2 border-danger/30 text-danger">suspended</Pill>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
                <Section title="Sessions" hint={`${u.sessions.active} active`}>
                  <ul className="space-y-2 text-sm">
                    {u.sessions.recent.map((s, i) => (
                      <li key={i} className="flex justify-between gap-3">
                        <span className="truncate text-muted-foreground">
                          {s.user_agent ?? "Unknown device"}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {relativeTime(s.created_at)}
                        </span>
                      </li>
                    ))}
                    {u.sessions.recent.length === 0 && (
                      <li className="text-muted-foreground">No sessions yet</li>
                    )}
                  </ul>
                </Section>
              </div>
            </>
          )}
        </DataState>
      </div>
      <ConfirmDialog
        open={dialog === "disable"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Disable ${u?.email ?? ""}?`}
        description="They are signed out everywhere immediately and cannot sign in until you enable the account again."
        action="Disable account"
        reason
        busy={act.isPending}
        onConfirm={(reason) =>
          act.mutate({ path: "/disable", body: { reason }, done: "Account disabled" })
        }
      />
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Delete ${u?.email ?? ""}?`}
        description="Removes the account and its memberships. Refused while they are the only owner of an organization."
        action="Delete user"
        typed={u?.email ?? ""}
        destructive
        busy={remove.isPending}
        onConfirm={(c) => remove.mutate(c)}
      />
    </div>
  );
}
