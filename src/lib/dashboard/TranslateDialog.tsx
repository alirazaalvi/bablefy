// AI translation spends credits, so it shows what it would do before it does it.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { aiTranslate, summarizeAi } from "@/lib/content/ai-translate-port";
import { blocker, fetchRunPreview } from "@/lib/dashboard/preview";
import { errorMessage } from "@/lib/errors";
import { localeName } from "@/lib/locales";
import type { EnvironmentName } from "@/lib/projects/api";
import { tenantKey, useTenant } from "@/lib/tenant";

export function TranslateDialog({
  projectId,
  projectName,
  env,
  locales,
  onClose,
  onDone,
}: {
  projectId: string;
  projectName: string;
  env: EnvironmentName;
  locales: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { current, hasPermission } = useTenant();
  const qc = useQueryClient();
  const [chosen, setChosen] = useState(locales);
  const [note, setNote] = useState("");
  const noted = !!note.trim();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const preview = useQuery({
    queryKey: tenantKey("ai-preview", current!.id, projectId, env, chosen.join(","), noted),
    queryFn: () => fetchRunPreview(projectId, env, chosen, noted),
    enabled: chosen.length > 0,
    // Adding a note changes the estimate; keep the dialog steady while it is worked out again.
    placeholderData: (previous) => previous,
    gcTime: 0,
  });
  const p = chosen.length ? preview.data : undefined;
  const problem = p ? blocker(p) : null;

  async function run() {
    if (!p) return;
    setBusy(true);
    try {
      const r = summarizeAi(
        await aiTranslate({
          projectId,
          env,
          items: p.items,
          context: note,
          onProgress: (done, total) => setProgress({ done, total }),
        }),
      );
      const text = `AI translated ${r.translated} strings${r.failed.length ? `, ${r.failed.length} failed: ${r.failed[0]!.error}` : ""}`;
      if (r.translated === 0 && r.failed.length) toast.error(text);
      else
        toast.success(text, {
          description: hasPermission("translations.approve")
            ? "The whole run can be undone for 30 days on the project page."
            : "Someone who can approve can undo the whole run on the project page.",
        });
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
      setProgress(null);
      void qc.invalidateQueries({ queryKey: ["keys", current!.id] });
      onDone();
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Translate with AI</DialogTitle>
          <DialogDescription>
            Missing translations in {projectName}, {env} environment. Text that already exists is
            never replaced.
          </DialogDescription>
        </DialogHeader>
        {locales.length > 1 && (
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">Languages</legend>
            <div className="flex flex-wrap gap-3">
              {locales.map((l) => (
                <label key={l} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={chosen.includes(l)}
                    onChange={(e) =>
                      setChosen((c) => (e.target.checked ? [...c, l] : c.filter((x) => x !== l)))
                    }
                  />
                  {localeName(l)}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="dash-ai-note">Context for the AI (optional)</Label>
          <textarea
            id="dash-ai-note"
            rows={3}
            maxLength={1000}
            disabled={busy}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Checkout screen of a banking app. Formal tone, the customer is a small-business owner."
            className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
          <p className="text-xs text-muted-foreground">
            Sent to the AI for every language, together with each string's own context.
            {noted ? " Translation memory is not used when you add a note." : ""}
          </p>
        </div>
        <div role="status" className="space-y-1.5 text-sm">
          {chosen.length === 0 && <p>Choose at least one language.</p>}
          {preview.isLoading && <p className="text-muted-foreground">Working out the run…</p>}
          {preview.error && <p className="text-danger">{(preview.error as Error).message}</p>}
          {p && p.count > 0 && (
            <ul className="list-disc space-y-1 pl-5">
              <li>
                {p.count.toLocaleString()} {p.count === 1 ? "string" : "strings"}
                {p.total > p.count
                  ? ` of ${p.total.toLocaleString()}; run it again for the rest`
                  : ""}
              </li>
              <li>{p.tm_matches.toLocaleString()} filled from translation memory at no cost</li>
              <li>
                {p.own_key
                  ? "Billed by your own AI provider; plan credits are not used"
                  : `At most ${p.max_credits.toLocaleString()} credits${p.quota === null ? "" : ` (${Math.max(0, p.quota - p.quota_used).toLocaleString()} left this month)`}`}
              </li>
              {p.budget !== null && (
                <li>
                  Project budget: {p.budget_used.toLocaleString()} of {p.budget.toLocaleString()}{" "}
                  used
                </li>
              )}
              <li>
                {p.goes_live
                  ? "A delivery includes unapproved text, so apps can receive these before anyone reviews them."
                  : "Nothing reaches apps that receive approved text only."}
              </li>
            </ul>
          )}
          {problem && <p className="text-warning">{problem}</p>}
          {progress && (
            <p className="text-muted-foreground">
              Processed {progress.done} of {progress.total}…
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || !p || !!problem || preview.isPlaceholderData}
            onClick={() => void run()}
          >
            {p && p.count > 0
              ? `Translate ${p.count.toLocaleString()} ${p.count === 1 ? "string" : "strings"}`
              : "Translate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
