import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Languages, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { tenantKey, useTenant } from "@/lib/tenant";
import { relativeTime } from "@/lib/team/format";
import { cn } from "@/lib/utils";
import {
  backTranslate,
  describeKeys,
  fetchLatestGeneration,
  fetchReview,
  lintSource,
  reviewWithAi,
  suggestFix,
  translateText,
  translationVariants,
  type StoredReview,
} from "@/lib/ai/api";
import { saveTranslation, setKeyContext, type TranslationCell } from "@/lib/content/api";

export const scoreTone = (n: number) =>
  n >= 90 ? "text-success" : n >= 70 ? "text-foreground" : "text-danger";

function Bar({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-20 text-muted-foreground">{label}</span>
      <div className="h-1.5 flex-1 rounded bg-secondary">
        <div
          className={cn(
            "h-1.5 rounded",
            value >= 90 ? "bg-success" : value >= 70 ? "bg-primary" : "bg-danger",
          )}
          style={{ width: `${value}%` }}
        />
      </div>
      <span className="w-7 text-right tabular-nums">{value}</span>
    </div>
  );
}

/** AI quality score for the selected translation: accuracy, fluency, terminology and tone, with the reasons. */
export function ReviewPanel({
  cell,
  canRun,
  canEdit,
  keyId,
  locale,
  onChanged,
}: {
  cell: TranslationCell | undefined;
  canRun: boolean;
  canEdit: boolean;
  keyId: string;
  locale: string;
  onChanged: () => void;
}) {
  const { current } = useTenant();
  const qc = useQueryClient();
  const key = tenantKey("ai-review", current!.id, cell?.id);
  const { data, isLoading } = useQuery({
    queryKey: key,
    enabled: !!cell,
    queryFn: () => fetchReview(cell!.id),
  });
  const run = useMutation({
    mutationFn: () => reviewWithAi([cell!.id]),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: key });
      if (r[0]?.autoApproved) {
        toast.success("Scored and approved automatically");
        onChanged();
      }
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!cell || cell.value === "")
    return (
      <p className="text-xs text-muted-foreground">
        Translate this string first, then ask AI to review it.
      </p>
    );
  const stale = data && data.value !== cell.value;
  const r: StoredReview | null | undefined = data;
  return (
    <div className="space-y-3">
      {isLoading ? (
        <p className="text-xs text-muted-foreground">Loading review…</p>
      ) : !r ? (
        <p className="text-xs text-muted-foreground">Not reviewed by AI yet.</p>
      ) : (
        <div className="panel space-y-2 p-3" role="region" aria-label="AI review">
          <div className="flex items-baseline justify-between">
            <span className={cn("text-2xl font-semibold tabular-nums", scoreTone(r.score))}>
              {r.score}
            </span>
            <span className="text-xs text-muted-foreground">
              {relativeTime(r.created_at)}
              {r.auto_approved ? " · auto-approved" : ""}
            </span>
          </div>
          {stale && (
            <p className="text-xs text-danger" role="status">
              The translation changed since this review. Review again for a current score.
            </p>
          )}
          <Bar label="Accuracy" value={r.accuracy} />
          <Bar label="Fluency" value={r.fluency} />
          <Bar label="Terminology" value={r.terminology} />
          <Bar label="Tone" value={r.tone} />
          {r.summary && <p className="pt-1 text-sm">{r.summary}</p>}
          {r.issues.length > 0 && (
            <ul className="space-y-1 text-xs">
              {r.issues.map((i, n) => (
                <li key={n} className="rounded border border-border p-2">
                  <span className="font-medium capitalize">{i.type}:</span> {i.message}
                  {i.suggestion && (
                    <div className="mt-0.5 text-muted-foreground">Try: “{i.suggestion}”</div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {canRun && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate()}>
            <Sparkles className="mr-1.5 size-3.5" />
            {r ? "Review again" : "Review with AI"}
          </Button>
        </div>
      )}
      {canRun && <BackTranslationCheck cell={cell} />}
      {canRun && canEdit && (
        <Alternatives cell={cell} keyId={keyId} locale={locale} onApplied={onChanged} />
      )}
      <Provenance cell={cell} />
    </div>
  );
}

/** Translates the translation back to the source language and shows where the meaning drifted. */
function BackTranslationCheck({ cell }: { cell: TranslationCell }) {
  const run = useMutation({
    mutationFn: () => backTranslate(cell.id),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const r = run.data;
  return (
    <div className="space-y-2">
      {r && (
        <div className="panel space-y-1.5 p-3 text-sm" role="region" aria-label="Back-translation">
          <div className="flex items-baseline justify-between">
            <span className="text-xs text-muted-foreground">Back into the source language</span>
            <span
              className={cn("font-semibold tabular-nums", scoreTone(r.similarity))}
              aria-label={`Meaning match ${r.similarity}`}
            >
              {r.similarity}%
            </span>
          </div>
          <p className="italic">{r.back}</p>
          {r.differences.length > 0 && (
            <ul className="list-disc pl-5 text-xs">
              {r.differences.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="flex justify-end">
        <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate()}>
          Back-translation check
        </Button>
      </div>
    </div>
  );
}

/** Formal, informal and shorter versions; choosing one saves it as a normal draft. */
function Alternatives({
  cell,
  keyId,
  locale,
  onApplied,
}: {
  cell: TranslationCell;
  keyId: string;
  locale: string;
  onApplied: () => void;
}) {
  const run = useMutation({
    mutationFn: () => translationVariants(cell.id),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const use = useMutation({
    mutationFn: (value: string) => saveTranslation(keyId, locale, value, cell.version, false),
    onSuccess: () => {
      toast.success("Alternative saved as a draft");
      run.reset();
      onApplied();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const entries = Object.entries(run.data ?? {}) as ["formal" | "informal" | "shorter", string][];
  return (
    <div className="space-y-2">
      {run.data && (
        <div className="panel divide-y divide-border" role="region" aria-label="Alternatives">
          {entries.length === 0 && (
            <p className="p-3 text-xs text-muted-foreground">No usable alternatives were found.</p>
          )}
          {entries.map(([kind, value]) => (
            <div key={kind} className="flex items-center justify-between gap-2 p-2.5 text-sm">
              <div className="min-w-0">
                <div className="text-xs capitalize text-muted-foreground">{kind}</div>
                <div className="break-words">{value}</div>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={use.isPending}
                aria-label={`Use the ${kind} version`}
                onClick={() => use.mutate(value)}
              >
                Use
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="flex justify-end">
        <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate()}>
          Show alternatives
        </Button>
      </div>
    </div>
  );
}

/** How an AI translation was produced: model, whose key, and which context it was given. */
function Provenance({ cell }: { cell: TranslationCell }) {
  const { current } = useTenant();
  const { data } = useQuery({
    queryKey: tenantKey("ai-generation", current!.id, cell.id, cell.version),
    queryFn: () => fetchLatestGeneration(cell.id, cell.value),
  });
  if (!data) return null;
  const c = data.context;
  const used = [
    c["screenshot"] === true && "screenshot",
    c["styleGuide"] && "style guide",
    Number(c["neighbors"]) > 0 && `${c["neighbors"]} nearby strings`,
    Number(c["otherLanguages"]) > 0 && `${c["otherLanguages"]} other languages`,
    Number(c["memoryMatches"]) > 0 && `${c["memoryMatches"]} memory matches`,
    Number(c["glossaryTerms"]) > 0 && `${c["glossaryTerms"]} glossary terms`,
    Number(c["corrections"]) > 0 && `${c["corrections"]} reviewer corrections`,
    c["plural"] && "plural rules",
  ].filter(Boolean);
  return (
    <div className="panel space-y-1 p-3 text-xs" role="region" aria-label="How this was produced">
      <div className="font-medium">How this was produced</div>
      <div className="text-muted-foreground">
        {data.via === "tm"
          ? "Exact translation-memory match"
          : `${data.model} (${data.provider}, ${data.key_source} key)`}{" "}
        · {relativeTime(data.created_at)}
      </div>
      {data.via === "model" && (
        <div>Context given: {used.length ? used.join(", ") : "source text only"}</div>
      )}
      {c["screenshot"] === false && <div>No screenshot supplied</div>}
      {data.safety.length > 0 && (
        <div className="text-danger">Held as a draft: {data.safety.join(" ")}</div>
      )}
    </div>
  );
}

/** "Fix with AI" for the QA warnings of a translation; the fix is saved as a normal draft only when you apply it. */
export function AiFix({
  cell,
  keyId,
  locale,
  onApplied,
}: {
  cell: TranslationCell;
  keyId: string;
  locale: string;
  onApplied: () => void;
}) {
  const [proposal, setProposal] = useState<{ value: string; explanation: string } | null>(null);
  const ask = useMutation({
    mutationFn: () => suggestFix(cell.id),
    onSuccess: (r) => setProposal(r),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const apply = useMutation({
    mutationFn: () => saveTranslation(keyId, locale, proposal!.value, cell.version, false),
    onSuccess: () => {
      toast.success("Fix applied as a draft");
      setProposal(null);
      onApplied();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="mt-2">
      {!proposal ? (
        <Button size="sm" variant="outline" disabled={ask.isPending} onClick={() => ask.mutate()}>
          <Sparkles className="mr-1.5 size-3.5" />
          Fix with AI
        </Button>
      ) : (
        <div
          className="space-y-2 rounded border border-border bg-card p-2.5"
          role="region"
          aria-label="Suggested fix"
        >
          <div className="break-words text-sm">{proposal.value}</div>
          {proposal.explanation && (
            <p className="text-xs text-muted-foreground">{proposal.explanation}</p>
          )}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setProposal(null)}>
              Dismiss
            </Button>
            <Button size="sm" disabled={apply.isPending} onClick={() => apply.mutate()}>
              Apply as draft
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Checks the source text for translatability problems and drafts translator context. */
export function SourceCheckPanel({
  keyId,
  projectId,
  context,
  canRun,
  canManage,
  onChanged,
}: {
  keyId: string;
  projectId: string;
  context: string;
  canRun: boolean;
  canManage: boolean;
  onChanged: () => void;
}) {
  const lint = useMutation({
    mutationFn: () => lintSource(projectId, [keyId]),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const describe = useMutation({
    mutationFn: () => describeKeys(projectId, [keyId]),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const apply = useMutation({
    mutationFn: (text: string) => setKeyContext(keyId, text),
    onSuccess: () => {
      toast.success("Context saved");
      describe.reset();
      onChanged();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const r = lint.data?.[0];
  const d = describe.data?.[0];
  if (!canRun)
    return (
      <p className="text-xs text-muted-foreground">You do not have permission to run AI checks.</p>
    );
  return (
    <div className="space-y-3">
      {lint.data && (
        <div className="panel space-y-2 p-3" role="region" aria-label="Source check">
          {!r ? (
            <p className="text-sm">No translation problems found in the source text.</p>
          ) : (
            <>
              <ul className="space-y-1 text-xs">
                {r.issues.map((i, n) => (
                  <li key={n} className="rounded border border-border p-2">
                    <span className="font-medium capitalize">{i.type}:</span> {i.message}
                  </li>
                ))}
              </ul>
              {r.suggestion && (
                <p className="text-sm">
                  Suggested wording: <span className="font-medium">“{r.suggestion}”</span>
                </p>
              )}
              {r.context && canManage && !context && (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span>Suggested context: {r.context}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={apply.isPending}
                    onClick={() => apply.mutate(r.context!)}
                  >
                    Use as context
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {d && (
        <div
          className="panel flex items-center justify-between gap-2 p-3 text-sm"
          role="region"
          aria-label="Suggested context"
        >
          <span>{d.context}</span>
          {canManage && (
            <Button size="sm" disabled={apply.isPending} onClick={() => apply.mutate(d.context)}>
              Save as context
            </Button>
          )}
        </div>
      )}
      {describe.data && describe.data.length === 0 && (
        <p className="text-xs text-muted-foreground">This string already has context.</p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={describe.isPending}
          onClick={() => describe.mutate()}
        >
          Suggest context
        </Button>
        <Button size="sm" variant="outline" disabled={lint.isPending} onClick={() => lint.mutate()}>
          <Sparkles className="mr-1.5 size-3.5" />
          Check source text
        </Button>
      </div>
    </div>
  );
}

/** Shows a comment or suggestion in the reader's own language. */
export function TranslateInline({ text }: { text: string }) {
  const { current } = useTenant();
  const [out, setOut] = useState<string | null>(null);
  const locale = typeof navigator !== "undefined" ? navigator.language : "en";
  const run = useMutation({
    mutationFn: () => translateText(current!.id, text, locale),
    onSuccess: setOut,
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="mt-1">
      {out === null ? (
        <Button variant="ghost" size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
          <Languages className="mr-1 size-3" /> Translate
        </Button>
      ) : (
        <p className="rounded bg-secondary/50 p-1.5 text-xs italic" role="note">
          {out}
        </p>
      )}
    </div>
  );
}
