import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { errorMessage } from "@/lib/errors";
import {
  DEFAULT_AI_SETTINGS,
  fetchAiBatches,
  fetchAiSettings,
  fetchCorrectionsStats,
  fetchStyleSuggestions,
  resolveStyleSuggestion,
  fetchStyleGuides,
  learnStyle,
  saveAiSettings,
  saveStyleGuide,
  undoAiBatch,
  type AiSettings,
} from "@/lib/ai/api";
import { fetchLocales, type ProjectRow } from "@/lib/projects/api";
import { AutopilotAccuracy, KeyQuestions } from "@/lib/projects/KeyQuestions";
import { tenantKey, useTenant } from "@/lib/tenant";

/** Style guide per language and AI autopilot for one project. */
export function AiAutomationPanel({ project }: { project: ProjectRow }) {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const qc = useQueryClient();
  const canConfigure = hasPermission("projects.configure");
  const guides = useQuery({
    queryKey: tenantKey("style-guides", orgId, project.id),
    queryFn: () => fetchStyleGuides(project.id),
  });
  const locales = useQuery({
    queryKey: tenantKey("project-locales", orgId, project.id),
    queryFn: () => fetchLocales(project.id),
  });
  const settings = useQuery({
    queryKey: tenantKey("ai-settings", orgId, project.id),
    queryFn: () => fetchAiSettings(project.id),
  });
  const corrections = useQuery({
    queryKey: tenantKey("corrections-stats", orgId, project.id),
    queryFn: () => fetchCorrectionsStats(orgId, project.id),
  });
  const suggestions = useQuery({
    queryKey: tenantKey("style-suggestions", orgId, project.id),
    queryFn: () => fetchStyleSuggestions(orgId, project.id),
  });
  const resolveSuggestion = useMutation({
    mutationFn: (v: { id: string; action: "accept" | "dismiss" }) =>
      resolveStyleSuggestion(v.id, v.action),
    onSuccess: async (r) => {
      toast.success(
        r.status === "accepted"
          ? r.added
            ? `Added ${r.added} rule${r.added === 1 ? "" : "s"} to the style guide`
            : "Those rules were already in the style guide"
          : "Dismissed",
      );
      await qc.invalidateQueries({ queryKey: tenantKey("style-suggestions", orgId, project.id) });
      await qc.invalidateQueries({ queryKey: tenantKey("style-guides", orgId, project.id) });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const canUndo = hasPermission("translations.approve");
  const batches = useQuery({
    queryKey: tenantKey("ai-batches", orgId, project.id),
    queryFn: () => fetchAiBatches(orgId, project.id),
  });
  const undo = useMutation({
    mutationFn: (id: string) => undoAiBatch(id),
    onSuccess: async (r) => {
      toast.success(
        `Reverted ${r.reverted} change${r.reverted === 1 ? "" : "s"}${r.kept ? `, kept ${r.kept} edited since` : ""}`,
      );
      await qc.invalidateQueries({ queryKey: tenantKey("ai-batches", orgId, project.id) });
      await qc.invalidateQueries({ queryKey: tenantKey("strings", orgId) });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const [text, setText] = useState<Record<string, string>>({});
  const [form, setForm] = useState<AiSettings>(DEFAULT_AI_SETTINGS);
  useEffect(() => {
    if (guides.data)
      setText(Object.fromEntries(guides.data.map((g) => [g.locale ?? "", g.instructions])));
  }, [guides.data]);
  useEffect(() => {
    if (settings.data) setForm(settings.data);
  }, [settings.data]);
  const scopes = ["", ...(locales.data ?? []).filter((l) => !l.is_source).map((l) => l.locale)];
  const [learned, setLearned] = useState<{
    scope: string;
    instructions: string;
    examples: number;
  } | null>(null);
  const learn = useMutation({
    mutationFn: (scope: string) => learnStyle(project.id, scope).then((r) => ({ ...r, scope })),
    onSuccess: setLearned,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const saveGuide = useMutation({
    mutationFn: (scope: string) =>
      saveStyleGuide(orgId, project.id, scope || null, text[scope] ?? ""),
    onSuccess: async () => {
      toast.success("Style guide saved");
      await qc.invalidateQueries({ queryKey: tenantKey("style-guides", orgId, project.id) });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const saveSettings = useMutation({
    mutationFn: () => saveAiSettings(orgId, project.id, form),
    onSuccess: async () => {
      toast.success("AI automation saved");
      await qc.invalidateQueries({ queryKey: tenantKey("ai-settings", orgId, project.id) });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <section className="panel p-6" aria-label="AI">
      <h2 className="text-base font-semibold">AI</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        A style guide steers every AI translation and review. Autopilot translates and reviews new
        strings in the background; nothing is approved unless you set a threshold.
      </p>
      <div className="mt-4 space-y-4">
        <AutopilotAccuracy projectId={project.id} />
        <KeyQuestions projectId={project.id} />
        {suggestions.data && suggestions.data.length > 0 && (
          <div className="space-y-2" role="region" aria-label="Suggested style rules">
            <Label>Suggested style rules</Label>
            {suggestions.data.map((s) => (
              <div key={s.id} className="rounded border border-border bg-card p-3 text-sm">
                <p className="text-xs text-muted-foreground">
                  {s.locale}: from {s.based_on} new reviewer corrections
                </p>
                <pre className="mt-1 whitespace-pre-wrap font-sans">{s.rules}</pre>
                {canConfigure && (
                  <div className="mt-2 flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={resolveSuggestion.isPending}
                      onClick={() => resolveSuggestion.mutate({ id: s.id, action: "dismiss" })}
                    >
                      Dismiss
                    </Button>
                    <Button
                      size="sm"
                      disabled={resolveSuggestion.isPending}
                      onClick={() => resolveSuggestion.mutate({ id: s.id, action: "accept" })}
                    >
                      Add to style guide
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {batches.data && batches.data.length > 0 && (
          <div className="space-y-1.5" role="region" aria-label="Recent AI runs">
            <Label>Recent AI runs</Label>
            <ul className="divide-y divide-border rounded-md border border-border text-sm">
              {batches.data.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="min-w-0">
                    <span className="font-medium">
                      {
                        {
                          bulk: "Bulk translation",
                          autopilot: "Autopilot",
                          agent: "Agent",
                          review: "AI review",
                          workflow: "Workflow",
                        }[b.source]
                      }
                    </span>{" "}
                    <span className="text-muted-foreground">
                      {[
                        b.translated ? `${b.translated} translated` : "",
                        b.approved ? `${b.approved} approved` : "",
                      ]
                        .filter(Boolean)
                        .join(", ")}
                      {" · "}
                      {new Date(b.created_at).toLocaleString()}
                      {b.undone_at && b.last_undo
                        ? ` · undone (${b.last_undo.reverted} reverted${b.last_undo.kept ? `, ${b.last_undo.kept} kept` : ""})`
                        : ""}
                    </span>
                  </span>
                  {canUndo && b.reverted < b.translated + b.approved && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={undo.isPending}
                      onClick={() => undo.mutate(b.id)}
                      aria-label={`Undo AI run from ${new Date(b.created_at).toLocaleString()}`}
                    >
                      Undo
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              Undo restores what the run changed, except anything edited since. Runs are kept for 30
              days.
            </p>
          </div>
        )}
        {corrections.data && corrections.data.total > 0 && (
          <p className="text-xs text-muted-foreground" role="status">
            {corrections.data.total} reviewer correction{corrections.data.total === 1 ? "" : "s"}{" "}
            across {corrections.data.languages} language
            {corrections.data.languages === 1 ? "" : "s"} are fed into new AI translations and
            reviews of similar strings
            {corrections.data.embedded > 0
              ? ` (${corrections.data.embedded} matched by meaning)`
              : ""}
            .
          </p>
        )}
        {scopes.map((scope) => (
          <div key={scope || "all"} className="space-y-1.5">
            <Label htmlFor={`sg-${scope || "all"}`}>
              Style guide — {scope ? scope : "all languages"}
            </Label>
            <textarea
              id={`sg-${scope || "all"}`}
              rows={2}
              disabled={!canConfigure}
              placeholder={
                scope
                  ? "e.g. Use informal “tú”, keep sentences short"
                  : "e.g. Friendly, concise, no exclamation marks"
              }
              value={text[scope] ?? ""}
              onChange={(e) => setText({ ...text, [scope]: e.target.value })}
              className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
            {canConfigure && (
              <div className="flex flex-wrap justify-end gap-2">
                {scope && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={learn.isPending}
                    onClick={() => learn.mutate(scope)}
                  >
                    Learn from reviewer edits
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saveGuide.isPending}
                  onClick={() => saveGuide.mutate(scope)}
                >
                  Save {scope ? scope : "general"} guide
                </Button>
              </div>
            )}
            {learned?.scope === scope && (
              <div
                className="rounded border border-border bg-card p-3 text-sm"
                role="region"
                aria-label="Suggested rules"
              >
                <p className="text-xs text-muted-foreground">
                  Suggested from {learned.examples} reviewer corrections of AI translations:
                </p>
                <pre className="mt-1 whitespace-pre-wrap font-sans">{learned.instructions}</pre>
                <div className="mt-2 flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setLearned(null)}>
                    Dismiss
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setText({
                        ...text,
                        [scope]: [text[scope]?.trim(), learned.instructions]
                          .filter(Boolean)
                          .join("\n"),
                      });
                      setLearned(null);
                    }}
                  >
                    Add to guide
                  </Button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-6 space-y-3 border-t border-border pt-4">
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Translate new strings automatically</span>
          <Switch
            aria-label="Translate new strings automatically"
            disabled={!canConfigure}
            checked={form.auto_translate}
            onCheckedChange={(v) => setForm({ ...form, auto_translate: v })}
          />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Review AI and submitted translations automatically</span>
          <Switch
            aria-label="Review translations automatically"
            disabled={!canConfigure}
            checked={form.auto_review}
            onCheckedChange={(v) => setForm({ ...form, auto_review: v })}
          />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            Ask before translating unclear strings
            <span className="block text-xs text-muted-foreground">
              The AI holds a string whose meaning is ambiguous and asks you, or your coding agent,
              what it means
            </span>
          </span>
          <Switch
            aria-label="Ask before translating unclear strings"
            disabled={!canConfigure}
            checked={form.ask_first}
            onCheckedChange={(v) => setForm({ ...form, ask_first: v })}
          />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Suggest style rules from reviewer corrections</span>
          <Switch
            aria-label="Suggest style rules automatically"
            disabled={!canConfigure}
            checked={form.auto_learn}
            onCheckedChange={(v) => setForm({ ...form, auto_learn: v })}
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="ai-approve-min">
              Approve automatically at or above (70–100, blank = never)
            </Label>
            <Input
              id="ai-approve-min"
              type="number"
              min={70}
              max={100}
              disabled={!canConfigure}
              value={form.auto_approve_min ?? ""}
              onChange={(e) =>
                setForm({
                  ...form,
                  auto_approve_min: e.target.value === "" ? null : Number(e.target.value),
                })
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ai-budget">Monthly AI budget in credits (blank = no limit)</Label>
            <Input
              id="ai-budget"
              type="number"
              min={0}
              disabled={!canConfigure}
              value={form.monthly_credit_budget ?? ""}
              onChange={(e) =>
                setForm({
                  ...form,
                  monthly_credit_budget: e.target.value === "" ? null : Number(e.target.value),
                })
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ai-alert">Alert chat and webhooks below</Label>
            <Input
              id="ai-alert"
              type="number"
              min={0}
              max={100}
              disabled={!canConfigure}
              value={form.alert_below}
              onChange={(e) => setForm({ ...form, alert_below: Number(e.target.value) })}
            />
          </div>
        </div>
        {canConfigure && (
          <div className="flex justify-end">
            <Button disabled={saveSettings.isPending} onClick={() => saveSettings.mutate()}>
              Save AI automation
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
