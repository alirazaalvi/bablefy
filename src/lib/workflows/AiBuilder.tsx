import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { draftWorkflow } from "@/lib/ai/api";
import { errorMessage } from "@/lib/errors";
import { saveSteps, STEP_META, type StepKind } from "@/lib/workflows/api";

/** Describe a pipeline in plain words; AI proposes the steps and you decide whether to replace the current ones. */
export function AiWorkflowBuilder({
  projectId,
  workflowId,
  onSaved,
}: {
  projectId: string;
  workflowId: string;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const draft = useMutation({
    mutationFn: () => draftWorkflow(projectId, text),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const save = useMutation({
    mutationFn: () =>
      saveSteps(
        workflowId,
        draft.data!.steps.map((s) => ({
          kind: s.kind as StepKind,
          enabled: s.enabled,
          config: s.config,
        })),
      ),
    onSuccess: () => {
      toast.success("Workflow saved");
      setOpen(false);
      draft.reset();
      setText("");
      onSaved();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Sparkles className="mr-1.5 size-3.5" /> Describe a workflow
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Describe a workflow</DialogTitle>
            <DialogDescription>
              Say what should happen to new strings. AI proposes the steps; nothing changes until
              you save.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="wf-describe">What should the pipeline do?</Label>
            <textarea
              id="wf-describe"
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="e.g. Use memory first, machine translate the rest, run checks, then send anything above 85 to reviewers"
              className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end">
            <Button
              disabled={draft.isPending || text.trim().length < 5}
              onClick={() => draft.mutate()}
            >
              Propose steps
            </Button>
          </div>
          {draft.data && (
            <div className="space-y-2" role="region" aria-label="Proposed workflow">
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                {draft.data.steps.map((s) => (
                  <li key={s.kind}>
                    {STEP_META[s.kind as StepKind]?.title ?? s.kind}
                    {s.config.quality_threshold !== undefined
                      ? ` · threshold ${s.config.quality_threshold}`
                      : ""}
                    {s.config.glossary_enforcement !== undefined
                      ? ` · glossary ${s.config.glossary_enforcement ? "enforced" : "optional"}`
                      : ""}
                  </li>
                ))}
              </ol>
              {draft.data.explanation && (
                <p className="text-xs text-muted-foreground">{draft.data.explanation}</p>
              )}
              <div className="flex justify-end">
                <Button disabled={save.isPending} onClick={() => save.mutate()}>
                  Replace the current steps
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
