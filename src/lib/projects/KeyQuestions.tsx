import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import {
  answerKeyQuestion,
  fetchAutopilotAccuracy,
  fetchKeyQuestions,
  type KeyQuestion,
} from "@/lib/ai/api";
import { tenantKey, useTenant } from "@/lib/tenant";

/** Strings the autopilot is holding back until someone says what they mean. */
export function KeyQuestions({ projectId }: { projectId: string }) {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const canAnswer = hasPermission("keys.manage");
  const questions = useQuery({
    queryKey: tenantKey("key-questions", orgId, projectId),
    queryFn: () => fetchKeyQuestions(orgId, projectId),
  });
  if (!questions.data?.length) return null;
  return (
    <div className="space-y-2" role="region" aria-label="Questions from the AI">
      <Label>Questions from the AI</Label>
      <p className="text-xs text-muted-foreground">
        These strings are on hold because their meaning is unclear. Your answer is added to the
        translator context and the string is translated on the next autopilot run.
      </p>
      {questions.data.map((q) => (
        <QuestionCard key={q.id} q={q} orgId={orgId} canAnswer={canAnswer} />
      ))}
    </div>
  );
}

function QuestionCard({
  q,
  orgId,
  canAnswer,
}: {
  q: KeyQuestion;
  orgId: string;
  canAnswer: boolean;
}) {
  const qc = useQueryClient();
  const [own, setOwn] = useState("");
  const answer = useMutation({
    mutationFn: (text: string) => answerKeyQuestion(q.id, text),
    onSuccess: async (r) => {
      toast.success(r.status === "answered" ? "Answer added to the context" : "Question dismissed");
      await qc.invalidateQueries({ queryKey: tenantKey("key-questions", orgId, q.project_id) });
      await qc.invalidateQueries({ queryKey: tenantKey("strings", orgId) });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="rounded border border-border bg-card p-3 text-sm">
      <p className="text-xs text-muted-foreground">
        <span className="font-mono">{q.key}</span>
        {q.waiting > 0 && ` · ${q.waiting} language${q.waiting === 1 ? "" : "s"} waiting`}
      </p>
      <p className="mt-1">“{q.source_text}”</p>
      <p className="mt-2 font-medium">{q.question}</p>
      {canAnswer && (
        <>
          <div className="mt-2 flex flex-wrap gap-2">
            {q.options.map((o) => (
              <Button
                key={o}
                size="sm"
                variant="outline"
                disabled={answer.isPending}
                onClick={() => answer.mutate(o)}
              >
                {o}
              </Button>
            ))}
          </div>
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (own.trim()) answer.mutate(own.trim());
            }}
          >
            <Input
              aria-label={`Your own answer for ${q.key}`}
              placeholder="Or describe it yourself"
              maxLength={300}
              value={own}
              onChange={(e) => setOwn(e.target.value)}
            />
            <Button size="sm" type="submit" disabled={answer.isPending || !own.trim()}>
              Answer
            </Button>
            <Button
              size="sm"
              type="button"
              variant="ghost"
              disabled={answer.isPending}
              onClick={() => answer.mutate("")}
            >
              Skip
            </Button>
          </form>
        </>
      )}
    </div>
  );
}

/** How often people kept what the AI approved on its own: the number that says whether autopilot can be trusted. */
export function AutopilotAccuracy({ projectId }: { projectId: string }) {
  const { current } = useTenant();
  const orgId = current!.id;
  const acc = useQuery({
    queryKey: tenantKey("autopilot-accuracy", orgId, projectId),
    queryFn: () => fetchAutopilotAccuracy(orgId, projectId),
  });
  const a = acc.data;
  if (!a || a.approved === 0 || a.rate === null) return null;
  return (
    <div
      className="rounded border border-border bg-card p-3"
      role="region"
      aria-label="Autopilot accuracy"
    >
      <p className="text-sm">
        <span className="text-2xl font-semibold tabular-nums">{a.rate}%</span>{" "}
        <span className="text-muted-foreground">
          of {a.approved} AI auto-approval{a.approved === 1 ? "" : "s"} in the last {a.days} days
          were left unchanged by reviewers
        </span>
      </p>
      {a.by_locale.length > 1 && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {a.by_locale.map((l) => (
            <li key={l.locale}>
              {l.locale}: {Math.round((100 * l.kept) / l.approved)}% of {l.approved}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
