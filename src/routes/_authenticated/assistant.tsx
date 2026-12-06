import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AiNotice } from "@/components/tms/AiNotice";
import { PageHeader } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import {
  askAssistant,
  checkConsistency,
  reviewWithAi,
  translateDocument,
  type AssistantAction,
  type AssistantReply,
} from "@/lib/ai/api";
import { downloadText, readFileText, saveTerm } from "@/lib/glossary/api";
import { createTask } from "@/lib/tasks/api";
import { useEnvironment } from "@/lib/projects/environment";
import { aiTranslate, summarizeAi } from "@/lib/content/ai-translate-port";
import { saveTranslation } from "@/lib/content/api";
import { startRun } from "@/lib/workflows/api";
import { errorMessage } from "@/lib/errors";
import { fetchLocales, fetchProjects } from "@/lib/projects/api";
import { tenantKey, useTenant } from "@/lib/tenant";
import { helpHandoff } from "@/lib/help/guides";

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
  done?: Record<number, string>;
}

function Assistant() {
  const { current } = useTenant();
  return <AssistantWorkspace key={current!.id} />;
}

function AssistantWorkspace() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const canAi = hasPermission("translations.ai");
  const canEdit = hasPermission("translations.edit");
  const [projectId, setProjectId] = useState("");
  const [question, setQuestion] = useState("");
  const [log, setLog] = useState<Exchange[]>([]);
  const [picked, setPicked] = useState<Record<number, Set<string>>>({});
  const handoffApplied = useRef(false);
  const projects = useQuery({
    queryKey: tenantKey("projects", orgId, "active"),
    queryFn: () => fetchProjects(orgId),
  });
  useEffect(() => {
    if (handoffApplied.current) return;
    const params = new URLSearchParams(window.location.search);
    const handoff = helpHandoff(params, orgId, projects.data ?? []);
    if (handoff) {
      handoffApplied.current = true;
      setProjectId(handoff.projectId);
      setQuestion(handoff.prompt);
    }
  }, [orgId, projects.data]);
  const pid = projectId || projects.data?.[0]?.id || "";
  const { env } = useEnvironment();
  const ask = useMutation({
    mutationFn: (q: string) =>
      askAssistant(
        pid,
        q,
        log.slice(-6).map((x) => ({ question: x.question, answer: x.reply.answer })),
        env,
      ),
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
          await saveTranslation(p.keyId, p.locale, p.after, p.version, false);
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
  const act = useMutation({
    mutationFn: async (v: { index: number; n: number; a: AssistantAction }) => {
      let msg = "";
      if (v.a.type === "translate") {
        const r = summarizeAi(
          await aiTranslate({ projectId: pid, env: v.a.environment, items: v.a.items }),
        );
        if (!r.translated && r.failed.length) throw new Error(r.failed[0]!.error);
        msg = `Translated ${r.translated}${r.failed.length ? `, ${r.failed.length} failed` : ""}. They await review.`;
      } else if (v.a.type === "review") {
        const done = await reviewWithAi(v.a.translationIds);
        const approved = done.filter((d) => d.autoApproved).length;
        msg = `Reviewed ${done.length}${approved ? `, ${approved} approved by your project's rule` : ""}.`;
      } else if (v.a.type === "workflow") {
        await startRun(v.a.workflowId);
        msg = "Workflow started";
      } else if (v.a.type === "task") {
        await createTask({
          projectId: pid,
          env,
          kind: v.a.kind,
          locale: v.a.locale,
          title: v.a.title,
          description: v.a.description,
          due: null,
          assignees: [],
        });
        msg = "Task created";
      } else {
        await saveTerm(orgId, {
          projectId: pid,
          term: v.a.term,
          pos: "",
          dnt: v.a.doNotTranslate,
          notes: v.a.notes,
          translations: v.a.translations,
        });
        msg = "Glossary term added";
      }
      return { ...v, msg };
    },
    onSuccess: ({ msg, ...v }) => {
      setLog((l) =>
        l.map((x, i) => (i === v.index ? { ...x, done: { ...(x.done ?? {}), [v.n]: msg } } : x)),
      );
      toast.success(msg);
    },
    onError: (e) => toast.error(errorMessage(e)),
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
        subtitle="Ask about a project, propose a bulk edit or have it start work. Nothing happens until you confirm."
      />
      <div className="max-w-3xl space-y-5 p-5 lg:p-8">
        <AiNotice>
          You are chatting with an AI system. Its answers are generated and can be wrong.
        </AiNotice>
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
            placeholder="e.g. Translate what is missing in German · Make the error messages less formal in French"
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
              <p data-ai-generated="true">{ex.reply.answer}</p>
              <p className="text-[11px] text-muted-foreground">AI-generated</p>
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
              {ex.reply.actions.map((a, n) => {
                const card = actionCard(a);
                return (
                  <div
                    key={n}
                    className="rounded border border-border p-2.5"
                    role="group"
                    aria-label={card.label}
                  >
                    <p>
                      <span className="font-medium">{card.title}</span>{" "}
                      <span className="text-xs text-muted-foreground">{card.meta}</span>
                      {card.note && (
                        <span className="block text-xs text-muted-foreground">{card.note}</span>
                      )}
                    </p>
                    <div className="mt-2 flex justify-end">
                      {ex.done?.[n] ? (
                        <span role="status" className="text-xs text-muted-foreground">
                          {ex.done[n]}
                        </span>
                      ) : (
                        <Button
                          size="sm"
                          disabled={act.isPending || !hasPermission(card.permission)}
                          onClick={() => act.mutate({ index, n, a })}
                        >
                          {card.button}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
              {ex.reply.truncated && (
                <p className="text-xs text-muted-foreground">Showing the first 50 matches.</p>
              )}
            </section>
          ))}
        <ConsistencyCard projectId={pid} />
        <DocumentCard />
      </div>
    </div>
  );
}

/** What a suggested action will do, in words the person can check before running it. */
function actionCard(a: AssistantAction) {
  const some = (n: number, total: number) => (total > n ? `${n} of ${total}` : `${n}`);
  switch (a.type) {
    case "translate":
      return {
        label: "Suggested translation",
        title: `Translate ${some(a.count, a.total)} untranslated strings`,
        meta: `${a.locales.join(", ")} · ${a.environment} · about ${a.credits} credit${a.credits === 1 ? "" : "s"}`,
        note: "Results await review. You can undo the run from the project's recent AI runs.",
        button: `Translate ${a.count}`,
        permission: "translations.ai" as const,
      };
    case "review":
      return {
        label: "Suggested review",
        title: `Review ${some(a.count, a.total)} translations with AI`,
        meta: `${a.locales.join(", ")} · ${a.environment}`,
        note: "If the project approves high scores automatically, that rule applies.",
        button: `Review ${a.count}`,
        permission: "translations.ai" as const,
      };
    case "workflow":
      return {
        label: "Suggested workflow run",
        title: a.name,
        meta: "workflow",
        note: "Runs the workflow's steps as configured.",
        button: "Run workflow",
        permission: "translations.ai" as const,
      };
    case "task":
      return {
        label: "Suggested task",
        title: a.title,
        meta: `${a.kind} · ${a.locale}`,
        note: a.description,
        button: "Create task",
        permission: "tasks.manage" as const,
      };
    case "glossary":
      return {
        label: "Suggested glossary term",
        title: a.term,
        meta: a.doNotTranslate
          ? "do not translate"
          : Object.entries(a.translations)
              .map(([l, v]) => `${l}: ${v}`)
              .join(" · "),
        note: "",
        button: "Add to glossary",
        permission: "glossary.manage" as const,
      };
  }
}

/** Looks for source terms translated several ways in one language. */
function ConsistencyCard({ projectId }: { projectId: string }) {
  const { current } = useTenant();
  const orgId = current!.id;
  const locales = useQuery({
    queryKey: tenantKey("project-locales", orgId, projectId),
    enabled: !!projectId,
    queryFn: () => fetchLocales(projectId),
  });
  const targets = (locales.data ?? []).filter((l) => !l.is_source).map((l) => l.locale);
  const [locale, setLocale] = useState("");
  const lang = locale || targets[0] || "";
  const run = useMutation({
    mutationFn: () => checkConsistency(projectId, lang),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <section className="panel space-y-3 p-4 text-sm" aria-label="Consistency check">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Consistency check</h2>
        <div className="flex items-center gap-2">
          <select
            aria-label="Language to check"
            className="h-8 rounded-md border border-border bg-card px-2 text-sm"
            value={lang}
            onChange={(e) => setLocale(e.target.value)}
          >
            {targets.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="outline"
            disabled={run.isPending || !lang}
            onClick={() => run.mutate()}
          >
            Check consistency
          </Button>
        </div>
      </div>
      {run.data && run.data.length === 0 && (
        <p role="status" className="text-muted-foreground">
          No inconsistent terms found.
        </p>
      )}
      {(run.data ?? []).map((f) => (
        <div key={f.term} className="rounded border border-border p-2.5">
          <div className="font-medium">{f.term}</div>
          <ul className="mt-1 text-xs">
            {f.variants.map((v) => (
              <li key={v.text}>
                “{v.text}” in {v.keys.join(", ")}
              </li>
            ))}
          </ul>
          {f.recommendation && (
            <p className="mt-1 text-xs text-muted-foreground">{f.recommendation}</p>
          )}
        </div>
      ))}
    </section>
  );
}

/** Translates a text, Markdown or HTML document while keeping its structure. */
function DocumentCard() {
  const { current } = useTenant();
  const orgId = current!.id;
  const [text, setText] = useState("");
  const [locale, setLocale] = useState("");
  const [format, setFormat] = useState<"text" | "markdown" | "html">("text");
  const run = useMutation({
    mutationFn: () => translateDocument(orgId, text, locale.trim(), format),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <section className="panel space-y-3 p-4 text-sm" aria-label="Document translation">
      <h2 className="font-semibold">Translate a document</h2>
      <textarea
        aria-label="Document text"
        rows={5}
        placeholder="Paste text, Markdown or HTML (up to 20,000 characters)…"
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm"
      />
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="file"
          aria-label="Document file"
          accept=".txt,.md,.markdown,.html,.htm,text/*"
          className="text-xs"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setText(await readFileText(f));
            setFormat(
              /\.html?$/i.test(f.name)
                ? "html"
                : /\.(md|markdown)$/i.test(f.name)
                  ? "markdown"
                  : "text",
            );
          }}
        />
        <input
          aria-label="Target language"
          placeholder="Language, e.g. de"
          value={locale}
          onChange={(e) => setLocale(e.target.value)}
          className="h-8 w-36 rounded-md border border-input bg-background px-2 text-sm"
        />
        <select
          aria-label="Document format"
          className="h-8 rounded-md border border-border bg-card px-2 text-sm"
          value={format}
          onChange={(e) => setFormat(e.target.value as typeof format)}
        >
          <option value="text">Plain text</option>
          <option value="markdown">Markdown</option>
          <option value="html">HTML</option>
        </select>
        <Button
          size="sm"
          disabled={run.isPending || !text.trim() || !locale.trim()}
          onClick={() => run.mutate()}
        >
          Translate document
        </Button>
      </div>
      {run.data && (
        <div className="space-y-2">
          <textarea
            aria-label="Translated document"
            readOnly
            rows={5}
            value={run.data.text}
            className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
          <div className="flex justify-end">
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                downloadText(
                  `translated-${locale.trim()}.${format === "html" ? "html" : format === "markdown" ? "md" : "txt"}`,
                  run.data!.text,
                )
              }
            >
              Download
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
