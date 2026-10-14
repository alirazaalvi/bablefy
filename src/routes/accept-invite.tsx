import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Globe2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { acceptInvitation, previewInvitation, ROLE_LABELS } from "@/lib/team/api";
import { errorMessage } from "@/lib/errors";

export const Route = createFileRoute("/accept-invite")({
  validateSearch: (search: Record<string, unknown>): { token?: string } =>
    typeof search["token"] === "string" ? { token: search["token"] } : {},
  head: () => ({
    meta: [
      { title: "Accept invitation · Lokalize Enterprise" },
      { name: "description", content: "Join an organization on Lokalize Enterprise." },
    ],
  }),
  component: AcceptInvitePage,
});

const REMEMBER_KEY = "lokalize.currentTenant";

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-background px-4">
      <div className="w-full max-w-sm rounded-xl border border-border bg-card p-8">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-md bg-primary text-primary-foreground">
            <Globe2 className="size-5" />
          </span>
          <div className="font-semibold">
            Lokalize{" "}
            <span className="block text-xs font-normal text-muted-foreground">Enterprise</span>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

function AcceptInvitePage() {
  const { token } = Route.useSearch();
  const navigate = useNavigate();
  const [problem, setProblem] = useState<string | null>(null);
  const preview = useQuery({
    queryKey: ["invitation-preview", token],
    enabled: !!token,
    queryFn: () => previewInvitation(token!),
    retry: false,
  });
  const session = useQuery({
    queryKey: ["accept-invite-session"],
    queryFn: async () => (await supabase.auth.getUser()).data.user?.email ?? null,
    retry: false,
  });
  const accept = useMutation({
    mutationFn: () => acceptInvitation(token!),
    onSuccess: (orgId) => {
      try {
        localStorage.setItem(REMEMBER_KEY, orgId);
      } catch {
        /* selection is only a convenience */
      }
      toast.success("You joined the organization");
      navigate({ to: "/", replace: true });
    },
    onError: (e) => setProblem(errorMessage(e)),
  });

  if (!token)
    return (
      <Shell>
        <h1 className="text-xl font-semibold">Invitation link incomplete</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Open the link from your invitation email again.
        </p>
      </Shell>
    );
  if (preview.isLoading || session.isLoading)
    return (
      <Shell>
        <p role="status" className="text-sm text-muted-foreground">
          Checking your invitation…
        </p>
      </Shell>
    );
  const inv = preview.data;
  if (!inv)
    return (
      <Shell>
        <h1 className="text-xl font-semibold">Invitation not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The link may be mistyped. Ask your administrator to send a new one.
        </p>
      </Shell>
    );
  const unusable =
    inv.status === "revoked"
      ? "This invitation has been revoked."
      : inv.status === "accepted"
        ? "This invitation has already been used."
        : inv.status === "expired" || inv.expired
          ? "This invitation has expired. Ask your administrator for a new one."
          : null;
  if (unusable)
    return (
      <Shell>
        <h1 className="text-xl font-semibold">Invitation unavailable</h1>
        <p role="alert" className="mt-2 text-sm text-muted-foreground">
          {unusable}
        </p>
      </Shell>
    );

  const back = `/accept-invite?token=${encodeURIComponent(token)}`;
  const email = session.data;
  const mismatch = !!email && email.toLowerCase() !== inv.email.toLowerCase();
  return (
    <Shell>
      <h1 className="text-xl font-semibold">Join {inv.org_name}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        You have been invited as <strong>{ROLE_LABELS[inv.role]}</strong> using {inv.email}.
      </p>
      {!email && (
        <div className="mt-6 space-y-2">
          <Button
            className="w-full"
            onClick={() => navigate({ to: "/auth", search: { redirect: back, email: inv.email } })}
          >
            Sign in to accept
          </Button>
          <Button
            variant="outline"
            className="w-full"
            onClick={() =>
              navigate({ to: "/auth", search: { redirect: back, email: inv.email, mode: "up" } })
            }
          >
            Create an account
          </Button>
        </div>
      )}
      {mismatch && (
        <div className="mt-6 space-y-3 text-sm">
          <p role="alert">
            You are signed in as {email}, but this invitation is for {inv.email}.
          </p>
          <Button
            variant="outline"
            className="w-full"
            onClick={async () => {
              await supabase.auth.signOut();
              navigate({ to: "/auth", search: { redirect: back, email: inv.email } });
            }}
          >
            Sign out and switch account
          </Button>
        </div>
      )}
      {email && !mismatch && (
        <div className="mt-6 space-y-3">
          {problem && (
            <p role="alert" className="text-sm text-danger">
              {problem}
            </p>
          )}
          <Button className="w-full" disabled={accept.isPending} onClick={() => accept.mutate()}>
            Accept invitation
          </Button>
        </div>
      )}
    </Shell>
  );
}
