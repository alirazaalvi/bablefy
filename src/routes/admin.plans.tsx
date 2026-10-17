import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { DataState } from "@/components/tms/DataState";
import { PageHeader } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Td, Th } from "@/components/admin/parts";
import { adminGet, adminPut } from "@/lib/admin/api";
import { errorMessage } from "@/lib/errors";

export const Route = createFileRoute("/admin/plans")({ component: Plans });

interface Plan {
  plan: string;
  mt_credits: number;
  members: number;
  projects: number;
  organizations: number;
}

function PlanRow({ p }: { p: Plan }) {
  const qc = useQueryClient();
  const [v, setV] = useState({
    mt_credits: String(p.mt_credits),
    members: String(p.members),
    projects: String(p.projects),
  });
  const dirty =
    Number(v.mt_credits) !== p.mt_credits ||
    Number(v.members) !== p.members ||
    Number(v.projects) !== p.projects;
  const save = useMutation({
    mutationFn: () =>
      adminPut(`/plans/${encodeURIComponent(p.plan)}`, {
        mt_credits: Number(v.mt_credits),
        members: Number(v.members),
        projects: Number(v.projects),
      }),
    onSuccess: () => {
      toast.success(`${p.plan} limits saved`);
      void qc.invalidateQueries({ queryKey: ["admin", "plans"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const field = (k: keyof typeof v, label: string) => (
    <Input
      aria-label={`${p.plan} ${label}`}
      type="number"
      min={0}
      className="h-8 w-32"
      value={v[k]}
      onChange={(e) => setV({ ...v, [k]: e.target.value })}
    />
  );
  return (
    <tr className="border-t border-border/60">
      <Td className="font-medium">{p.plan}</Td>
      <Td>{field("mt_credits", "MT credits")}</Td>
      <Td>{field("members", "members")}</Td>
      <Td>{field("projects", "projects")}</Td>
      <Td className="text-muted-foreground">{p.organizations}</Td>
      <Td className="text-right">
        <Button
          size="sm"
          disabled={!dirty || save.isPending}
          aria-label={`Save ${p.plan}`}
          onClick={() => save.mutate()}
        >
          Save
        </Button>
      </Td>
    </tr>
  );
}

function Plans() {
  const q = useQuery({
    queryKey: ["admin", "plans"],
    queryFn: () => adminGet<{ plans: Plan[] }>("/plans"),
  });
  return (
    <div>
      <PageHeader
        title="Plans"
        subtitle="Limits applied to every organization on a plan (changes take effect immediately)"
      />
      <div className="p-5 lg:p-8">
        <DataState
          isLoading={q.isLoading}
          error={q.error as Error | null}
          onRetry={() => q.refetch()}
        >
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50 text-left text-xs text-muted-foreground">
                  <Th>Plan</Th>
                  <Th>MT credits / month</Th>
                  <Th>Members</Th>
                  <Th>Active projects</Th>
                  <Th>Organizations</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {q.data?.plans.map((p) => (
                  <PlanRow key={`${p.plan}-${p.mt_credits}-${p.members}-${p.projects}`} p={p} />
                ))}
              </tbody>
            </table>
          </div>
        </DataState>
      </div>
    </div>
  );
}
