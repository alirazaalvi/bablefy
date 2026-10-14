import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { UserPlus } from "lucide-react";
import { PageHeader } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { useTenant } from "@/lib/tenant";
import {
  AssignmentsPanel,
  InvitationsPanel,
  InviteDialog,
  MatrixPanel,
  MembersPanel,
} from "@/lib/team/TeamPanels";

export const Route = createFileRoute("/_authenticated/team")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Team & RBAC · Lokalize Enterprise" },
      {
        name: "description",
        content: "Role permissions matrix and linguist language-pair assignments.",
      },
      { property: "og:title", content: "Team & RBAC · Lokalize Enterprise" },
      {
        property: "og:description",
        content: "Role permissions matrix and linguist language-pair assignments.",
      },
    ],
  }),
  component: Team,
});

function Team() {
  const { current, hasPermission } = useTenant();
  const [inviting, setInviting] = useState(false);
  return (
    <div>
      <PageHeader
        title="Team & RBAC"
        subtitle={`${current!.name} · your role: ${current!.role}`}
        actions={
          hasPermission("team.manage") ? (
            <Button
              variant="outline"
              onClick={() => setInviting(true)}
              className="border-primary/25 bg-primary/5 text-primary shadow-none"
            >
              <UserPlus />
              Invite member
            </Button>
          ) : undefined
        }
      />
      <div className="grid gap-0 p-5 lg:p-8">
        <MembersPanel />
        <InvitationsPanel />
        <MatrixPanel />
        <AssignmentsPanel />
      </div>
      <InviteDialog open={inviting} onOpenChange={setInviting} />
    </div>
  );
}
