import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { askHelp } from "@/lib/ai/api";
import { guides, searchGuides } from "@/lib/help/guides";
import { fetchProjects } from "@/lib/projects/api";
import { tenantKey, useTenant } from "@/lib/tenant";
import { errorMessage } from "@/lib/errors";

import manifest from "../../../integrations/figma/manifest.json?raw";
import plugin from "../../../integrations/figma/main.js?raw";
import pluginUi from "../../../integrations/figma/ui.html?raw";

const figmaDownloads = [
  ["manifest.json", manifest],
  ["main.js", plugin],
  ["ui.html", pluginUi],
] as const;

function downloadPluginFile(name: string, source: string) {
  const url = URL.createObjectURL(new Blob([source], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const Route = createFileRoute("/_authenticated/help")({
  head: () => ({ meta: [{ title: "Help · Bablefy" }] }),
  component: Help,
});

function Help() {
  const { current } = useTenant();
  return <HelpWorkspace key={current!.id} />;
}

function HelpWorkspace() {
  const { current, can, hasPermission } = useTenant();
  const orgId = current!.id;
  const canAi = hasPermission("translations.ai");
  const [question, setQuestion] = useState("");
  const [query, setQuery] = useState("");
  const [active, setActive] = useState("");
  const [step, setStep] = useState(0);
  const [projectId, setProjectId] = useState("");
  const [message, setMessage] = useState("");
  const [aiSelected, setAiSelected] = useState(false);
  const projects = useQuery({
    queryKey: tenantKey("projects", orgId, "active"),
    queryFn: () => fetchProjects(orgId),
    enabled: canAi,
  });

  function selectGuide(id: string, fromAi = false) {
    setActive(id);
    setStep(0);
    setMessage("");
    setAiSelected(fromAi);
  }

  const ask = useMutation({
    mutationFn: (text: string) => askHelp(orgId, text, active || undefined),
    onSuccess: ({ guide }) => {
      if (guide && guides.some((item) => item.id === guide)) {
        selectGuide(guide, true);
      } else {
        setMessage(
          "I couldn't match that to a supported task. Choose a topic below or try asking another way.",
        );
      }
    },
    onError: (error) => {
      setMessage(`${errorMessage(error)} Choose a topic below to continue.`);
    },
  });

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("guide");
    if (guides.some((guide) => guide.id === requested)) setActive(requested!);
  }, []);

  useEffect(() => {
    setProjectId(localStorage.getItem(`lokalize.project.${orgId}`) ?? "");
  }, [orgId]);

  const selectedProject =
    projects.data?.find((project) => project.id === projectId) ?? projects.data?.[0];
  const matches = searchGuides(query);
  const selected = guides.find((guide) => guide.id === active);
  const allowed = selected?.permission !== "admin" || can(["owner", "admin"]);
  const destination = selected?.stepRoutes?.[step] ?? selected?.route ?? "/";
  const destinations: Record<string, string> = {
    "/": "Dashboard",
    "/projects": "Projects",
    "/strings": "Strings",
    "/review": "Review queue",
    "/glossaries": "Glossaries & Memory",
    "/workflows": "AI Workflows",
    "/team": "Team",
    "/settings": "Settings",
    "/tasks": "Tasks",
    "/reports": "Reports",
  };
  const assistantLink =
    selectedProject && selected?.assistantPrompt
      ? `/assistant?help=${encodeURIComponent(selected.id)}&org=${encodeURIComponent(orgId)}&project=${encodeURIComponent(selectedProject.id)}`
      : "";

  return (
    <div>
      <PageHeader title="Help" subtitle="Tell us what you want to do, and get the next step." />
      <div className="mx-auto max-w-3xl space-y-5 p-5 lg:p-8">
        <section className="panel space-y-4 p-5 lg:p-6" aria-label="Ask for help">
          <div>
            <h2 className="text-lg font-semibold">What would you like to do?</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Describe your goal, or choose a common task to get started.
            </p>
          </div>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const text = question.trim();
              if (text.length < 2) return;
              if (canAi) {
                ask.mutate(text);
              } else {
                const found = searchGuides(text);
                if (found.length === 1) selectGuide(found[0]!.id);
                else
                  setMessage(
                    found.length
                      ? "Choose a matching topic below."
                      : "Choose a topic below, or try different words.",
                  );
                setQuery(text);
              }
            }}
          >
            <label htmlFor="help-question" className="sr-only">
              Describe what you want to do
            </label>
            <input
              id="help-question"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              maxLength={500}
              placeholder="For example, how do I translate my app?"
              className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"
            />
            <Button type="submit" disabled={ask.isPending || question.trim().length < 2}>
              {canAi && <Sparkles aria-hidden />} {ask.isPending ? "Finding help…" : "Find help"}
            </Button>
          </form>
          {canAi && (
            <p className="text-xs text-muted-foreground">
              AI chooses a relevant guide from Bablefy's help content.
            </p>
          )}
          {message && (
            <p role="status" className="text-sm text-muted-foreground">
              {message}
            </p>
          )}
          <div className="flex flex-wrap gap-2" role="group" aria-label="Common tasks">
            {["start", "translate", "strings", "team"].map((id) => {
              const guide = guides.find((item) => item.id === id)!;
              return (
                <Button
                  key={id}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => selectGuide(id)}
                >
                  {guide.title}
                </Button>
              );
            })}
          </div>
        </section>

        {selected && (
          <section aria-labelledby="help-guide-title" className="panel space-y-5 p-5 lg:p-6">
            <div>
              <p className="text-xs font-medium text-muted-foreground">
                Step {step + 1} of {selected.steps.length}
                {aiSelected ? " · AI-selected guide" : ""}
              </p>
              <h2 id="help-guide-title" className="mt-1 text-lg font-semibold">
                {selected.title}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">{selected.summary}</p>
            </div>
            <p className="text-sm" aria-live="polite">
              {selected.steps[step]}
            </p>
            <div className="flex flex-wrap gap-2">
              {allowed ? (
                <Button asChild>
                  <Link to={destination as never}>
                    Open {destinations[destination] ?? selected.title}
                  </Link>
                </Button>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Ask an owner or admin to open this section.
                </p>
              )}
              {step > 0 && (
                <Button variant="outline" onClick={() => setStep(step - 1)}>
                  Previous step
                </Button>
              )}
              {step < selected.steps.length - 1 && (
                <Button variant="outline" onClick={() => setStep(step + 1)}>
                  Next step
                </Button>
              )}
            </div>
            {selected.id === "figma" && (
              <div role="group" aria-label="Figma plugin files" className="flex flex-wrap gap-2">
                {figmaDownloads.map(([name, source]) => (
                  <Button
                    key={name}
                    variant="outline"
                    onClick={() => downloadPluginFile(name, source)}
                  >
                    Download {name}
                  </Button>
                ))}
              </div>
            )}
            {selected.assistantPrompt && (
              <div className="space-y-3 border-t border-border pt-4">
                <h3 className="font-medium">Let the assistant help</h3>
                <p className="text-sm text-muted-foreground">
                  The assistant can propose work for you to review and confirm.
                </p>
                {!canAi ? (
                  <p className="text-sm text-muted-foreground">
                    Ask an administrator for permission to use AI tools.
                  </p>
                ) : projects.isLoading ? (
                  <p className="text-sm">Loading projects…</p>
                ) : projects.isError ? (
                  <p className="text-sm">
                    Could not load projects.{" "}
                    <button className="underline" onClick={() => void projects.refetch()}>
                      Retry
                    </button>
                  </p>
                ) : !selectedProject ? (
                  <p className="text-sm text-muted-foreground">
                    Create a project before using the assistant.
                  </p>
                ) : (
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="space-y-1 text-sm">
                      Project
                      <select
                        aria-label="Project for assistant"
                        value={selectedProject.id}
                        onChange={(event) => setProjectId(event.target.value)}
                        className="block h-10 rounded-md border border-input bg-background px-3"
                      >
                        {projects.data?.map((project) => (
                          <option key={project.id} value={project.id}>
                            {project.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Button asChild variant="outline">
                      <a href={assistantLink}>Ask assistant</a>
                    </Button>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        <details className="panel p-5" open={!!query}>
          <summary className="cursor-pointer font-medium">Browse all help topics</summary>
          <div className="mt-4 space-y-3">
            <label htmlFor="help-search" className="text-sm font-medium">
              Search help
            </label>
            <input
              id="help-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search tasks and features"
              className="block h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            />
            <div className="grid gap-1 sm:grid-cols-2">
              {matches.map((guide) => (
                <button
                  key={guide.id}
                  type="button"
                  onClick={() => selectGuide(guide.id)}
                  aria-current={selected?.id === guide.id ? "true" : undefined}
                  className="rounded-md px-3 py-2 text-left text-sm hover:bg-muted aria-[current=true]:bg-primary/10 aria-[current=true]:text-primary"
                >
                  {guide.title}
                </button>
              ))}
            </div>
            {matches.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No guides found.{" "}
                <button className="underline" onClick={() => setQuery("")}>
                  Clear search
                </button>
              </p>
            )}
          </div>
        </details>
      </div>
    </div>
  );
}
