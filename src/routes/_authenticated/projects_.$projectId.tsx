import { AiAutomationPanel } from "@/lib/projects/AiAutomationPanel";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DataState } from "@/components/tms/DataState";
import { PageHeader, Pill } from "@/components/tms/status";
import { tenantKey, useTenant } from "@/lib/tenant";
import { archiveProject, fetchProject, formatLabel, restoreProject } from "@/lib/projects/api";
import {
  DangerPanel,
  DetailsPanel,
  DistributionPanel,
  LocalesPanel,
  PromotePanel,
  RepoSyncPanel,
  useProjectInvalidation,
} from "@/lib/projects/ProjectPanels";
import { errorMessage } from "@/lib/errors";

export const Route = createFileRoute("/_authenticated/projects_/$projectId")({
  head: () => ({
    meta: [
      { title: "Project · Bablefy Enterprise" },
      { name: "description", content: "Project settings, locales and repository sync." },
    ],
  }),
  component: ProjectDetail,
});

function ProjectDetail() {
  const { projectId } = Route.useParams();
  const { current, hasPermission } = useTenant();
  const navigate = useNavigate();
  const refresh = useProjectInvalidation(projectId);
  const {
    data: project,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: tenantKey("project", current!.id, projectId),
    queryFn: async () => {
      const p = await fetchProject(projectId);
      return p && p.org_id === current!.id ? p : null;
    },
  });
  const toggle = useMutation({
    mutationFn: () =>
      project!.archived_at ? restoreProject(projectId) : archiveProject(projectId),
    onSuccess: async () => {
      await refresh();
      toast.success(project!.archived_at ? "Project restored" : "Project archived");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div>
      <DataState
        isLoading={isLoading}
        error={error as Error | null}
        onRetry={() => refetch()}
        isEmpty={!project}
        emptyTitle="Project not found"
        emptyDescription="It may have been deleted, or it belongs to another organization."
      >
        {project && (
          <>
            <PageHeader
              title={project.name}
              subtitle={`${project.repo || "No repository"} · ${formatLabel(project.format)}${project.archived_at ? " · Archived" : ""}`}
              actions={
                <>
                  <Button variant="ghost" asChild>
                    <Link to="/projects">
                      <ArrowLeft /> Projects
                    </Link>
                  </Button>
                  {project.archived_at && <Pill>archived</Pill>}
                  {hasPermission("projects.configure") && (
                    <Button
                      variant="outline"
                      disabled={toggle.isPending}
                      onClick={() => toggle.mutate()}
                    >
                      {project.archived_at ? "Restore project" : "Archive project"}
                    </Button>
                  )}
                </>
              }
            />
            <div className="grid gap-5 p-5 lg:p-8">
              <DetailsPanel key={project.id + project.name} project={project} />
              <LocalesPanel project={project} />
              <PromotePanel project={project} />
              <AiAutomationPanel project={project} />
              <DistributionPanel project={project} />
              <RepoSyncPanel project={project} />
              <DangerPanel project={project} onGone={() => navigate({ to: "/projects" })} />
            </div>
          </>
        )}
      </DataState>
    </div>
  );
}
