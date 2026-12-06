import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Minus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DataState } from "@/components/tms/DataState";
import { Pill } from "@/components/tms/status";
import { tenantKey, useTenant, type OrgRole } from "@/lib/tenant";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import * as api from "@/lib/team/api";
import { initials, relativeTime } from "@/lib/team/format";
import { sendInvitationEmailFn } from "@/lib/team/team.functions";

const select = "h-9 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60";

function useInvalidate(...domains: string[]) {
  const qc = useQueryClient();
  const { current } = useTenant();
  return () =>
    Promise.all(domains.map((d) => qc.invalidateQueries({ queryKey: tenantKey(d, current!.id) })));
}

function useAction<T>(
  refresh: () => Promise<unknown>,
  fn: (v: T) => Promise<unknown>,
  ok: string,
  after?: () => void,
) {
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      after?.();
      await refresh();
      toast.success(ok);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

/** Roles the signed-in member may assign to `target` (TEAM-5): admins never touch owners. */
export function assignableRoles(callerRole: OrgRole, targetRole: OrgRole): OrgRole[] {
  if (callerRole !== "owner" && targetRole === "owner") return [];
  return callerRole === "owner" ? api.ROLES : api.ROLES.filter((r) => r !== "owner");
}

export function MembersPanel() {
  const { current, userId, hasPermission } = useTenant();
  const orgId = current!.id;
  const refresh = useInvalidate("members");
  const [removing, setRemoving] = useState<api.Member | null>(null);
  const [transferTo, setTransferTo] = useState<api.Member | null>(null);
  const [leaving, setLeaving] = useState(false);
  const {
    data = [],
    isLoading,
    error,
    refetch,
  } = useQuery({ queryKey: tenantKey("members", orgId), queryFn: () => api.fetchMembers(orgId) });
  const canManage = hasPermission("team.manage");
  const role = useAction(
    refresh,
    ({ id, r }: { id: string; r: OrgRole }) => api.changeMemberRole(orgId, id, r),
    "Role updated",
  );
  const remove = useAction(
    refresh,
    (id: string) => api.removeMember(orgId, id),
    "Member removed",
    () => setRemoving(null),
  );
  const transfer = useAction(
    refresh,
    (id: string) => api.transferOwnership(orgId, id),
    "Ownership transferred",
    () => setTransferTo(null),
  );
  const leave = useAction(
    refresh,
    () => api.leaveOrganization(orgId),
    "You left the organization",
    () => {
      setLeaving(false);
      window.location.assign("/");
    },
  );

  return (
    <section>
      <h2 className="mb-5 text-base font-semibold">Members</h2>
      <DataState
        isLoading={isLoading}
        error={error as Error | null}
        onRetry={() => refetch()}
        isEmpty={data.length === 0}
        emptyTitle="No members"
      >
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full min-w-[650px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50 text-left text-xs text-muted-foreground">
                {["Member", "Email", "Role", "Last active", ""].map((h, i) => (
                  <th key={i} className="px-6 py-4 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((m) => {
                const self = m.user_id === userId;
                const options = assignableRoles(current!.role, m.role);
                return (
                  <tr key={m.user_id} className="border-t border-border/60">
                    <td className="px-6 py-3">
                      <div className="flex items-center gap-3">
                        <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-xs font-semibold text-primary">
                          {initials(m.display_name ?? m.email)}
                        </span>
                        {m.display_name ?? m.email.split("@")[0]}
                        {self && <Pill>you</Pill>}
                      </div>
                    </td>
                    <td className="px-6 py-3 text-muted-foreground">{m.email}</td>
                    <td className="px-6 py-3">
                      {canManage && !self && options.length > 0 ? (
                        <select
                          aria-label={`Role for ${m.email}`}
                          className={select}
                          value={m.role}
                          onChange={(e) =>
                            role.mutate({ id: m.user_id, r: e.target.value as OrgRole })
                          }
                        >
                          {options.map((r) => (
                            <option key={r} value={r}>
                              {api.ROLE_LABELS[r]}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <Pill>{api.ROLE_LABELS[m.role]}</Pill>
                      )}
                    </td>
                    <td className="px-6 py-3 text-muted-foreground">
                      {relativeTime(m.last_active_at)}
                    </td>
                    <td className="px-6 py-3 text-right">
                      {current!.role === "owner" && !self && (
                        <Button variant="ghost" size="sm" onClick={() => setTransferTo(m)}>
                          Make owner
                        </Button>
                      )}
                      {canManage && !self && (current!.role === "owner" || m.role !== "owner") && (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove ${m.email}`}
                          onClick={() => setRemoving(m)}
                        >
                          Remove
                        </Button>
                      )}
                      {self && (
                        <Button variant="ghost" size="sm" onClick={() => setLeaving(true)}>
                          Leave
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </DataState>
      <ConfirmDialog
        open={!!removing}
        title={`Remove ${removing?.email}?`}
        body="They lose access immediately. Their translations stay attributed to them."
        action="Remove member"
        busy={remove.isPending}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.user_id)}
      />
      <ConfirmDialog
        open={!!transferTo}
        title={`Transfer ownership to ${transferTo?.email}?`}
        body="They become the Owner and you become an Admin. This cannot be undone by you."
        action="Transfer ownership"
        busy={transfer.isPending}
        onClose={() => setTransferTo(null)}
        onConfirm={() => transferTo && transfer.mutate(transferTo.user_id)}
      />
      <ConfirmDialog
        open={leaving}
        title="Leave this organization?"
        body="You lose access to all of its projects. The last owner cannot leave."
        action="Leave organization"
        busy={leave.isPending}
        onClose={() => setLeaving(false)}
        onConfirm={() => leave.mutate(undefined as never)}
      />
    </section>
  );
}

function ConfirmDialog({
  open,
  title,
  body,
  action,
  busy,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  body: string;
  action: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="destructive" disabled={busy} onClick={onConfirm}>
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function InviteDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { current } = useTenant();
  const activeOrg = useRef(current?.id);
  activeOrg.current = current?.id;
  const refresh = useInvalidate("invitations");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OrgRole>("translator");
  const [problem, setProblem] = useState<string | null>(null);
  const [link, setLink] = useState<{ orgId: string; value: string } | null>(null);
  const [deliveryFailed, setDeliveryFailed] = useState(false);
  const invite = useMutation({
    mutationFn: async () => {
      const orgId = current!.id;
      const issued = await api.createInvitation(orgId, email, role);
      const out = await sendInvitationEmailFn({ data: { token: issued.token } });
      return { orgId, out };
    },
    onSuccess: async ({ orgId, out }) => {
      if (activeOrg.current !== orgId) return;
      await refresh();
      if (out.sent) {
        toast.success(`Invitation sent to ${email.trim()}`);
        onOpenChange(false);
        setEmail("");
        setLink(null);
      } else {
        setDeliveryFailed(out.reason === "delivery_failed");
        setLink({ orgId, value: out.link });
      }
      setProblem(null);
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  const roles = api.ROLES.filter((r) => r !== "owner");
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setLink(null);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite member</DialogTitle>
          <DialogDescription>They receive a link that is valid for 7 days.</DialogDescription>
        </DialogHeader>
        {link?.orgId === current!.id ? (
          <div className="space-y-3 text-sm">
            <p>
              {deliveryFailed ? "Email delivery failed." : "Email delivery is not configured."}{" "}
              Share this link with {email.trim()}:
            </p>
            <div className="flex gap-2">
              <Input
                readOnly
                aria-label="Invitation link"
                value={link.value}
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button
                type="button"
                variant="outline"
                aria-label="Copy link"
                onClick={() =>
                  navigator.clipboard
                    ?.writeText(link.value)
                    .then(() => toast.success("Link copied"))
                }
              >
                <Copy />
              </Button>
            </div>
          </div>
        ) : (
          <form
            noValidate
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const p = api.validateInvite(email, role);
              setProblem(p);
              if (!p) invite.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="inv-email">Email</Label>
              <Input
                id="inv-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-role">Role</Label>
              <select
                id="inv-role"
                aria-describedby="inv-role-help"
                className={cn(select, "w-full")}
                value={role}
                onChange={(e) => setRole(e.target.value as OrgRole)}
              >
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {api.ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
              <p id="inv-role-help" className="text-xs text-muted-foreground">
                {api.ROLE_SUMMARY[role]}
              </p>
            </div>
            {problem && (
              <p role="alert" className="text-xs text-danger">
                {problem}
              </p>
            )}
            <DialogFooter>
              <Button type="submit" disabled={invite.isPending}>
                Send invitation
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function InvitationsPanel() {
  const { current, hasPermission } = useTenant();
  const activeOrg = useRef(current?.id);
  activeOrg.current = current?.id;
  const refresh = useInvalidate("invitations");
  const [manualLink, setManualLink] = useState<{
    orgId: string;
    link: string;
    failed: boolean;
  } | null>(null);
  const { data = [], isLoading } = useQuery({
    queryKey: tenantKey("invitations", current!.id),
    queryFn: () => api.fetchInvitations(current!.id),
    enabled: hasPermission("team.manage"),
  });
  const resend = useMutation({
    mutationFn: async (id: string) => {
      const orgId = current!.id;
      const i = await api.resendInvitation(id);
      const out = await sendInvitationEmailFn({ data: { token: i.token } });
      return { orgId, out };
    },
    onSuccess: async ({ orgId, out }) => {
      if (activeOrg.current !== orgId) return;
      await refresh();
      if (out.sent) toast.success("Invitation resent");
      else setManualLink({ orgId, link: out.link, failed: out.reason === "delivery_failed" });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const revoke = useMutation({
    mutationFn: api.revokeInvitation,
    onSuccess: async () => {
      await refresh();
      toast.success("Invitation revoked");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!hasPermission("team.manage") || (!isLoading && data.length === 0)) return null;
  return (
    <section className="mt-10">
      <h2 className="mb-5 text-base font-semibold">Pending invitations</h2>
      {manualLink?.orgId === current!.id && (
        <div className="mb-4 space-y-2 text-sm" role="status">
          <p>
            {manualLink.failed ? "Email delivery failed." : "Email delivery is not configured."}{" "}
            Share the new invitation link manually.
          </p>
          <Input
            readOnly
            aria-label="Resent invitation link"
            value={manualLink.link}
            onFocus={(event) => event.currentTarget.select()}
          />
        </div>
      )}
      <div className="panel divide-y divide-border">
        {data.map((i) => (
          <div key={i.id} className="flex flex-wrap items-center gap-3 px-6 py-3 text-sm">
            <span className="min-w-48 flex-1 font-medium">{i.email}</span>
            <Pill>{api.ROLE_LABELS[i.role]}</Pill>
            <span className="text-muted-foreground">expires {relativeTime(i.expires_at)}</span>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Resend invitation to ${i.email}`}
              disabled={resend.isPending}
              onClick={() => resend.mutate(i.id)}
            >
              Resend
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Revoke invitation to ${i.email}`}
              disabled={revoke.isPending}
              onClick={() => revoke.mutate(i.id)}
            >
              Revoke
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}

export function MatrixPanel() {
  const { current, can, hasPermission } = useTenant();
  const orgId = current!.id;
  const qc = useQueryClient();
  const editable = can(["owner", "admin"]);
  const isOwner = can(["owner"]);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: tenantKey("role-matrix", orgId),
    queryFn: () => api.fetchMatrix(orgId),
  });
  const toggle = useMutation({
    mutationFn: ({
      role,
      permission,
      allowed,
    }: {
      role: OrgRole;
      permission: string;
      allowed: boolean;
    }) => api.setPermission(orgId, role, permission, allowed),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: tenantKey("role-matrix", orgId) });
      await qc.invalidateQueries({ queryKey: tenantKey("permissions", orgId) });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <section className="mt-10">
      <h2 className="mb-1 text-base font-semibold">Role permissions</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Six roles cover most teams. Pick the one that matches what the person does; fine-tune any
        permission in the table.
      </p>
      <dl
        className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
        aria-label="What each role is for"
      >
        {api.ROLES.map((r) => (
          <div key={r} className="rounded-lg border border-border bg-card p-3">
            <dt className="text-sm font-semibold">{api.ROLE_LABELS[r]}</dt>
            <dd className="mt-0.5 text-xs text-muted-foreground">{api.ROLE_SUMMARY[r]}</dd>
          </div>
        ))}
      </dl>
      <DataState isLoading={isLoading} error={error as Error | null} onRetry={() => refetch()}>
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full min-w-[720px] table-fixed text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50 text-left text-xs text-muted-foreground">
                <th className="w-[30%] px-6 py-4 font-semibold">Permission</th>
                {api.ROLES.map((r) => (
                  <th key={r} className="px-3 py-4 text-center font-semibold">
                    {api.ROLE_LABELS[r]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(data?.permissions ?? []).map((p) => (
                <tr key={p.key} className="border-t border-border/60">
                  <td className="px-6 py-3">
                    <div>{p.description}</div>
                    <div className="font-mono text-xs text-muted-foreground">{p.key}</div>
                  </td>
                  {api.ROLES.map((r) => {
                    const on = r === "owner" ? true : !!data?.matrix[p.key]?.[r];
                    // The database enforces the same: only an owner changes the admin column, and nobody grants
                    // a permission they do not have.
                    const locked =
                      r === "owner" ||
                      !editable ||
                      (!isOwner && (r === "admin" || (!on && !hasPermission(p.key))));
                    return (
                      <td key={r} className="px-3 py-3 text-center">
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={locked}
                          aria-label={`${p.description} · ${api.ROLE_LABELS[r]}`}
                          aria-pressed={on}
                          onClick={() =>
                            toggle.mutate({ role: r, permission: p.key, allowed: !on })
                          }
                          className={cn(
                            "mx-auto grid size-7 place-items-center rounded border",
                            on
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border text-muted-foreground",
                          )}
                        >
                          {on ? <Check className="size-3.5" /> : <Minus className="size-3.5" />}
                        </Button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DataState>
    </section>
  );
}

const PAIR_COLORS = [
  "bg-success/20 text-success",
  "bg-warning/20 text-warning",
  "bg-ai/20 text-ai",
  "bg-primary/20 text-primary",
];

export function AssignmentsPanel() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const refresh = useInvalidate("assignments");
  const qc = useQueryClient();
  const canManage = hasPermission("team.manage");
  const members = useQuery({
    queryKey: tenantKey("members", orgId),
    queryFn: () => api.fetchMembers(orgId),
  });
  const assignments = useQuery({
    queryKey: tenantKey("assignments", orgId),
    queryFn: () => api.fetchAssignments(orgId),
  });
  const restricted = useQuery({
    queryKey: tenantKey("assignment-restriction", orgId),
    queryFn: () => api.fetchRestriction(orgId),
  });
  const projects = useQuery({
    queryKey: tenantKey("assignment-projects", orgId),
    enabled: canManage,
    queryFn: async () => {
      const [p, l] = await Promise.all([
        supabase
          .from("projects")
          .select("id, name, source_locale")
          .eq("org_id", orgId)
          .is("archived_at", null),
        supabase
          .from("project_locales")
          .select("project_id, locale, is_source")
          .eq("org_id", orgId),
      ]);
      if (p.error) throw p.error;
      return (p.data ?? []).map((x) => ({
        ...x,
        targets: (l.data ?? [])
          .filter((y) => y.project_id === x.id && !y.is_source)
          .map((y) => y.locale),
      }));
    },
  });
  const [draft, setDraft] = useState<{ user: string; project: string; target: string } | null>(
    null,
  );
  const add = useMutation({
    mutationFn: async () => {
      const proj = projects.data?.find((p) => p.id === draft!.project);
      if (!proj || !draft!.target) throw new Error("Choose a project and a language.");
      await api.addAssignment(orgId, {
        project_id: proj.id,
        user_id: draft!.user,
        source_locale: proj.source_locale,
        target_locale: draft!.target,
      });
    },
    onSuccess: async () => {
      setDraft(null);
      await refresh();
      toast.success("Assignment added");
    },
    onError: (e) =>
      toast.error(
        /duplicate|unique/i.test(errorMessage(e))
          ? "That assignment already exists."
          : errorMessage(e),
      ),
  });
  const remove = useMutation({
    mutationFn: api.removeAssignment,
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const restrict = useMutation({
    mutationFn: (v: boolean) => api.setRestriction(orgId, v),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: tenantKey("assignment-restriction", orgId) });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const linguists = (members.data ?? []).filter(
    (m) => m.role === "translator" || m.role === "reviewer",
  );
  const projectName = (id: string) => projects.data?.find((p) => p.id === id)?.name;
  return (
    <section>
      <div className="mb-5 mt-10 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">Language assignments</h2>
        {canManage && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              role="switch"
              checked={!!restricted.data}
              disabled={restrict.isPending}
              onChange={(e) => restrict.mutate(e.target.checked)}
            />
            Restricted to assigned pairs only
          </label>
        )}
      </div>
      <DataState
        isLoading={members.isLoading || assignments.isLoading}
        error={(members.error ?? assignments.error) as Error | null}
        isEmpty={linguists.length === 0}
        emptyTitle="No translators or reviewers yet"
        emptyDescription="Invite linguists to assign them language pairs."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {linguists.map((m, i) => {
            const mine = (assignments.data ?? []).filter((a) => a.user_id === m.user_id);
            const proj = projects.data?.find((p) => p.id === draft?.project);
            return (
              <div key={m.user_id} className="panel p-5">
                <div className="flex items-center gap-3">
                  <span
                    className={cn(
                      "grid size-10 place-items-center rounded-lg text-sm font-semibold",
                      PAIR_COLORS[i % PAIR_COLORS.length],
                    )}
                  >
                    {initials(m.display_name ?? m.email)}
                  </span>
                  <div>
                    <div className="text-sm font-semibold">{m.display_name ?? m.email}</div>
                    <div className="text-xs text-muted-foreground">{api.ROLE_LABELS[m.role]}</div>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-1">
                  {mine.length === 0 && (
                    <span className="text-xs text-muted-foreground">No pairs assigned</span>
                  )}
                  {mine.map((a) => (
                    <span
                      key={a.id}
                      title={projectName(a.project_id)}
                      className="inline-flex items-center gap-1 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-xs"
                    >
                      {a.source_locale.split("-")[0]!.toUpperCase()} ➔{" "}
                      {a.target_locale.toUpperCase()}
                      {canManage && (
                        <button
                          type="button"
                          aria-label={`Remove ${a.source_locale} to ${a.target_locale} for ${m.email}`}
                          onClick={() => remove.mutate(a.id)}
                        >
                          <X className="size-3" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
                {canManage && draft?.user !== m.user_id && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="mt-3"
                    aria-label={`Add pair for ${m.email}`}
                    onClick={() =>
                      setDraft({
                        user: m.user_id,
                        project: projects.data?.[0]?.id ?? "",
                        target: "",
                      })
                    }
                  >
                    Add pair
                  </Button>
                )}
                {canManage && draft?.user === m.user_id && (
                  <form
                    className="mt-3 space-y-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      add.mutate();
                    }}
                  >
                    <select
                      aria-label="Project"
                      className={cn(select, "w-full")}
                      value={draft.project}
                      onChange={(e) => setDraft({ ...draft, project: e.target.value, target: "" })}
                    >
                      {projects.data?.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Language"
                      className={cn(select, "w-full")}
                      value={draft.target}
                      onChange={(e) => setDraft({ ...draft, target: e.target.value })}
                    >
                      <option value="">Language…</option>
                      {proj?.targets.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                    <div className="flex gap-2">
                      <Button type="submit" size="sm" disabled={add.isPending}>
                        Assign
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setDraft(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                )}
                <div className="mt-4 text-xs text-muted-foreground">
                  {restricted.data
                    ? "Restricted to assigned pairs only"
                    : "May work on any language"}
                </div>
              </div>
            );
          })}
        </div>
      </DataState>
    </section>
  );
}
