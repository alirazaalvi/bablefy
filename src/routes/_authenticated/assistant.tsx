import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { askAssistant, type AssistantReply } from "@/lib/ai/api";
import { saveTranslation } from "@/lib/content/api";
import { errorMessage } from "@/lib/errors";
import { fetchProjects } from "@/lib/projects/api";
import { tenantKey, useTenant } from "@/lib/tenant";

export const Route = createFileRoute("/_authenticated/assistant")({
  head: () => ({
    meta: [
      { title: "Assistant · Bablefy" },
      { name: "description", content: "Ask questions about a project and propose bulk edits." },
    ],
  }),
  component: Assistant,
});

interface Exchange {
  question: string;
  reply: AssistantReply;
  applied?: string;
}

function Assistant() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const canAi = hasPermission("translations.ai");
  const canEdit = hasPermission("translations.edit");
  const [projectId, setProjectId] = useState("");
  const [question, setQuestion] = useState("");
  const [log, setLog] = useState<Exchange[]>([]);
  const [picked, setPicked] = useState<Record<number, Set<string>>>({});
  const projects = useQuery({
    queryKey: tenantKey("projects", orgId, "active"),
    queryFn: () => fetchProjects(orgId),
  });
  const pid = projectId || projects.data?.[0]?.id || "";
  const ask = useMutation({
    mutationFn: (q: string) => askAssistant(pid, q),
    onSuccess: (reply, q) => {
      setLog((l) => {
        setPicked((p) => ({
          ...p,
          [l.length]: new Set(reply.proposals.map((x) => x.translationId)),
        }));
        return [...l, { question: q, reply }];
      });
      setQuestion("");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const apply = useMutation({
    mutationFn: async (v: { index: number }) => {
      const ex = log[v.index]!;
      const chosen = ex.reply.proposals.filter((p) => picked[v.index]?.has(p.translationId));
      let ok = 0;
      const failed: string[] = [];
      for (const p of chosen) {
        try {
          await saveTranslation(p.keyId, p.locale, p.after, null, false);
          ok++;
        } catch (e) {
          failed.push(`${p.key} (${p.locale}): ${errorMessage(e)}`);
        }
      }
      return { ok, failed, index: v.index };
    },
    onSuccess: ({ ok, failed, index }) => {
      const msg = `Applied ${ok} edit${ok === 1 ? "" : "s"} as drafts${failed.length ? `; ${failed.length} failed` : ""}.`;
      setLog((l) => l.map((x, i) => (i === index ? { ...x, applied: msg } : x)));
      if (failed.length) toast.error(failed[0]!);
      else toast.success(msg);
    },
  });
  if (!canAi)
    return (
      <div>
        <PageHeader title="Assistant" />
        <p className="p-5 text-sm text-muted-foreground lg:p-8">
          You do not have permission to use AI tools.
        </p>
      </div>
    );
  return (
    <div>
      <PageHeader
        title="Assistant"
        subtitle="Ask about a project or propose a bulk edit. Nothing changes until you apply it."
      />
      <div className="max-w-3xl space-y-5 p-5 lg:p-8">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Project"
            className="h-9 rounded-md border border-border bg-card px-2 text-sm"
            value={pid}
            onChange={(e) => setProjectId(e.target.value)}
          >
            {(projects.data ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (question.trim() && pid) ask.mutate(question.trim());
          }}
        >
          <input
            aria-label="Ask the assistant"
            placeholder="e.g. Show drafts in German · Make the error messages less formal in French"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"
          />
          <Button type="submit" disabled={ask.isPending || !question.trim() || !pid}>
            <Sparkles /> Ask
          </Button>
        </form>
        {log
          .map((ex, index) => ({ ex, index }))
          .reverse()
          .map(({ ex, index }) => (
            <section
              key={index}
              className="panel space-y-3 p-4 text-sm"
              aria-label={`Answer to ${ex.question}`}
            >
              <p className="text-xs text-muted-foreground">“{ex.question}”</p>
              <p>{ex.reply.answer}</p>
              {ex.reply.proposals.length > 0 ? (
                <>
                  <ul className="space-y-2">
                    {ex.reply.proposals.map((p) => (
                      <li key={p.translationId} className="rounded border border-border p-2.5">
                        <label className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            aria-label={`Apply to ${p.key} (${p.locale})`}
                            className="mt-1"
                            checked={picked[index]?.has(p.translationId) ?? false}
                            disabled={!!ex.applied}
                            onChange={(e) => {
                              const next = new Set(picked[index]);
                              if (e.target.checked) next.add(p.translationId);
                              else next.delete(p.translationId);
                              setPicked({ ...picked, [index]: next });
                            }}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="font-mono text-xs">{p.key}</span>{" "}
                            <span className="text-xs text-muted-foreground">{p.locale}</span>
                            <span className="block text-xs text-muted-foreground line-through">
                              {p.value}
                            </span>
                            <span className="block break-words">{p.after}</span>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                  {ex.applied ? (
                    <p role="status" className="text-xs text-muted-foreground">
                      {ex.applied}
                    </p>
                  ) : canEdit ? (
                    <div className="flex justify-end">
                      <Button
                        disabled={apply.isPending || !(picked[index]?.size ?? 0)}
                        onClick={() => apply.mutate({ index })}
                      >
                        Apply {picked[index]?.size ?? 0} as drafts
                      </Button>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      You can review these, but editing needs translations.edit.
                    </p>
                  )}
                </>
              ) : (
                ex.reply.matches.length > 0 && (
                  <ul className="max-h-72 divide-y divide-border overflow-auto rounded border border-border">
                    {ex.reply.matches.map((m) => (
                      <li key={m.translationId} className="px-3 py-2">
                        <span className="font-mono text-xs">{m.key}</span>{" "}
                        <span className="text-xs text-muted-foreground">
                          {m.locale} · {m.status}
                        </span>
                        <div className="truncate">
                          {m.value || <em className="text-muted-foreground">empty</em>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )
              )}
              {ex.reply.truncated && (
                <p className="text-xs text-muted-foreground">Showing the first 50 matches.</p>
              )}
            </section>
          ))}
      </div>
    </div>
  );
}
