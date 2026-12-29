import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ExternalLink,
  ImagePlus,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Pill, StatusBadge, Tokenized } from "@/components/tms/status";
import { tenantKey, useTenant } from "@/lib/tenant";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { relativeTime } from "@/lib/team/format";
import { fetchMembers } from "@/lib/team/api";
import { applyTmMatch, useTmMatches } from "@/lib/glossary/tm";
import {
  acceptSuggestion,
  addComment,
  addSuggestion,
  deleteComment,
  editComment,
  extractMentions,
  fetchComments,
  fetchHistory,
  fetchKeyIssues,
  fetchProjectRepo,
  linkKeyIssue,
  fetchQa,
  fetchSuggestions,
  rejectSuggestion,
  restoreRevision,
  unlinkKeyIssue,
  voteSuggestion,
  type TranslationCell,
} from "@/lib/content/api";
import { AiFix, TranslateInline } from "@/components/tms/editor/AiPanels";
import { TrackerIssueForm } from "./TrackerIssueForm";
import { createKeyIssueFn } from "@/lib/projects/repo-sync.functions";
import { aiTranslate } from "@/lib/content/ai-translate-port";
import { deleteAsset, fetchAssets, uploadAsset, fetchStorageAvailable } from "@/lib/content/assets";
import type { EnvironmentName } from "@/lib/projects/api";

/** Blocking errors and warnings for the selected translation (CNT-8). */
export function QaPanel({
  cell,
  fix,
}: {
  cell: TranslationCell | undefined;
  fix?: { keyId: string; locale: string; onApplied: () => void } | undefined;
}) {
  const { current } = useTenant();
  const { data = [] } = useQuery({
    queryKey: tenantKey("qa", current!.id, cell?.id, cell?.version),
    enabled: !!cell && cell.value !== "",
    queryFn: () => fetchQa(cell!.id),
  });
  if (data.length === 0) return null;
  return (
    <div
      className="mx-4 mt-4 rounded border border-danger/40 bg-danger/10 p-3 text-xs"
      role="region"
      aria-label="QA warnings"
    >
      <div className="mb-1 flex items-center gap-1.5 font-medium text-danger">
        <AlertTriangle className="size-3.5" /> QA Warnings
      </div>
      <ul className="space-y-0.5 text-foreground/80">
        {data.map((f, i) => (
          <li key={`${f.rule}${i}`} data-severity={f.severity}>
            • {f.message}{" "}
            <span className="text-muted-foreground">
              ({f.rule}
              {f.severity === "error" ? ", blocks approval" : ""})
            </span>
          </li>
        ))}
      </ul>
      {fix && cell && (
        <AiFix cell={cell} keyId={fix.keyId} locale={fix.locale} onApplied={fix.onApplied} />
      )}
    </div>
  );
}

export function TmPanel({
  keyId,
  projectId,
  sourceLocale,
  locale,
  sourceText,
  cell,
  canEdit,
  onApplied,
}: {
  keyId: string;
  projectId: string;
  sourceLocale: string;
  locale: string;
  sourceText: string;
  cell: TranslationCell | undefined;
  canEdit: boolean;
  onApplied: () => void;
}) {
  const { current } = useTenant();
  void projectId;
  const { data = [], isLoading } = useTmMatches({
    orgId: current!.id,
    sourceLocale,
    targetLocale: locale,
    text: sourceText,
  });
  const apply = useMutation({
    mutationFn: (target: string) =>
      applyTmMatch(keyId, locale, { target_text: target }, cell?.version ?? null),
    onSuccess: () => {
      toast.success("Suggestion applied");
      onApplied();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (isLoading)
    return <p className="text-xs text-muted-foreground">Searching translation memory…</p>;
  if (data.length === 0)
    return (
      <p className="text-xs text-muted-foreground">No translation memory matches for this text.</p>
    );
  return (
    <div className="space-y-2">
      {data.map((m) => (
        <div key={m.id} className="panel flex items-center gap-3 p-2.5">
          <div
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded font-mono text-xs font-semibold",
              m.score > 90 ? "bg-success/15 text-success" : "bg-warning/15 text-warning",
            )}
          >
            {m.score}%
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm">
              <Tokenized text={m.target_text} />
            </div>
            <div className="truncate text-xs text-muted-foreground">from “{m.source_text}”</div>
          </div>
          {canEdit && (
            <Button
              variant="ghost"
              size="sm"
              disabled={apply.isPending}
              onClick={() => apply.mutate(m.target_text)}
              className="rounded border border-border px-2 py-1 text-xs hover:bg-accent"
            >
              Apply
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}

export function AiPanel({
  keyId,
  projectId,
  env,
  locale,
  cell,
  canRun,
  onDone,
}: {
  keyId: string;
  projectId: string;
  env: EnvironmentName;
  locale: string;
  cell: TranslationCell | undefined;
  canRun: boolean;
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  const run = useMutation({
    mutationFn: () =>
      aiTranslate({
        projectId,
        env,
        items: [{ keyId, locale }],
        overwrite: !!cell?.value,
        ...(note.trim() ? { context: note } : {}),
      }),
    onSuccess: (r) => {
      const item = r[0];
      if (item?.status === "error") toast.error(item.error ?? "AI translation failed");
      else {
        toast.success(
          item?.status === "skipped" ? "Nothing to translate" : "AI suggestion applied",
        );
        onDone();
      }
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="panel p-2.5">
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="flex items-center gap-1 font-medium text-ai">
          <Sparkles className="size-3" />
          AI translation
        </span>
        {cell && <StatusBadge status={cell.status} />}
      </div>
      <div className="text-sm">
        {cell?.status === "ai" && cell.value ? (
          <Tokenized text={cell.value} />
        ) : (
          <span className="text-muted-foreground">No AI suggestion stored for this language.</span>
        )}
      </div>
      {canRun && (
        <input
          aria-label="Context for the AI"
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Optional: tell the AI what this text is for"
          className="mt-2 h-8 w-full rounded border border-input bg-background px-2 text-xs"
        />
      )}
      {canRun && (
        <div className="mt-2 flex justify-end">
          <Button
            variant="ghost"
            size="sm"
            disabled={run.isPending}
            onClick={() => run.mutate()}
            className="rounded bg-ai/20 px-2 py-1 text-xs font-medium text-ai hover:bg-ai/30"
          >
            {cell?.value ? "Retranslate with AI" : "Translate with AI"}
          </Button>
        </div>
      )}
    </div>
  );
}

export function HistoryPanel({
  translationId,
  version,
  canEdit,
  onRestored,
}: {
  translationId: string | undefined;
  version: number | null;
  canEdit: boolean;
  onRestored: () => void;
}) {
  const { current } = useTenant();
  const { data = [], isLoading } = useQuery({
    queryKey: tenantKey("history", current!.id, translationId, version),
    enabled: !!translationId,
    queryFn: () => fetchHistory(translationId!),
  });
  const restore = useMutation({
    mutationFn: (id: string) => restoreRevision(id, version),
    onSuccess: () => {
      toast.success("Revision restored as a draft");
      onRestored();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (isLoading) return <p className="text-xs text-muted-foreground">Loading history…</p>;
  if (data.length === 0) return <p className="text-xs text-muted-foreground">No revisions yet.</p>;
  return (
    <ol className="space-y-2">
      {data.map((r) => (
        <li key={r.id} className="panel p-2.5 text-sm">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              {relativeTime(r.created_at)} · {r.source}
              {r.self_approved ? " · self-approved" : ""}
            </span>
            <span>
              {r.prev_status} → {r.new_status}
            </span>
          </div>
          <div className="mt-1 break-words">
            <Tokenized text={r.new_value || "(empty)"} />
          </div>
          {canEdit && r.new_value && (
            <div className="mt-2 flex justify-end">
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Restore revision from ${relativeTime(r.created_at)}`}
                disabled={restore.isPending}
                onClick={() => restore.mutate(r.id)}
                className="rounded border border-border px-2 py-1 text-xs"
              >
                Restore
              </Button>
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Proposals for a translation. Members vote; an editor accepts one, which becomes a draft for the normal review. */
export function SuggestionsPanel({
  keyId,
  locale,
  canSuggest,
  canEdit,
  onAccepted,
}: {
  keyId: string;
  locale: string;
  canSuggest: boolean;
  canEdit: boolean;
  onAccepted: () => void;
}) {
  const { current, userId } = useTenant();
  const qc = useQueryClient();
  const orgId = current!.id;
  const key = tenantKey("suggestions", orgId, keyId, locale);
  const { data = [], isLoading } = useQuery({
    queryKey: key,
    queryFn: () => fetchSuggestions(keyId, locale),
  });
  const members = useQuery({
    queryKey: tenantKey("members", orgId),
    queryFn: () => fetchMembers(orgId),
  });
  const [text, setText] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const fail = (e: unknown) => toast.error(errorMessage(e));
  const add = useMutation({
    mutationFn: () => addSuggestion(keyId, locale, text),
    onSuccess: async () => {
      setText("");
      await refresh();
    },
    onError: fail,
  });
  const vote = useMutation({
    mutationFn: (v: { id: string; vote: -1 | 0 | 1 }) => voteSuggestion(v.id, v.vote),
    onSuccess: refresh,
    onError: fail,
  });
  const accept = useMutation({
    mutationFn: acceptSuggestion,
    onSuccess: async () => {
      toast.success("Suggestion accepted as a draft");
      await refresh();
      onAccepted();
    },
    onError: fail,
  });
  const reject = useMutation({ mutationFn: rejectSuggestion, onSuccess: refresh, onError: fail });
  const name = (id: string) => members.data?.find((m) => m.user_id === id);
  return (
    <div className="space-y-3">
      {isLoading ? (
        <p className="text-xs text-muted-foreground">Loading suggestions…</p>
      ) : data.length === 0 ? (
        <p className="text-xs text-muted-foreground">No open suggestions.</p>
      ) : (
        <ul className="space-y-2">
          {data.map((s) => {
            const mine = s.author_id === userId;
            return (
              <li key={s.id} className="panel p-2.5 text-sm">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {s.from_agent
                      ? "AI agent"
                      : (name(s.author_id)?.display_name ?? name(s.author_id)?.email ?? "Member")}
                  </span>
                  <span>{relativeTime(s.created_at)}</span>
                </div>
                <div className="mt-1 break-words">
                  <Tokenized text={s.value} />
                </div>
                {s.from_agent && s.agent_note && (
                  <p className="mt-1 text-xs text-muted-foreground">Reason: {s.agent_note}</p>
                )}
                <TranslateInline text={s.value} />
                <div className="mt-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1" role="group" aria-label="Votes">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label="Upvote suggestion"
                      aria-pressed={s.my_vote === 1}
                      disabled={!canSuggest || mine || vote.isPending}
                      onClick={() => vote.mutate({ id: s.id, vote: s.my_vote === 1 ? 0 : 1 })}
                      className={cn(s.my_vote === 1 && "text-primary")}
                    >
                      <ThumbsUp className="size-3" />
                    </Button>
                    <span className="min-w-6 text-center text-xs tabular-nums" aria-label="Score">
                      {s.score}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label="Downvote suggestion"
                      aria-pressed={s.my_vote === -1}
                      disabled={!canSuggest || mine || vote.isPending}
                      onClick={() => vote.mutate({ id: s.id, vote: s.my_vote === -1 ? 0 : -1 })}
                      className={cn(s.my_vote === -1 && "text-danger")}
                    >
                      <ThumbsDown className="size-3" />
                    </Button>
                  </div>
                  <div className="flex gap-1">
                    {(mine || canEdit) && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={reject.isPending}
                        onClick={() => reject.mutate(s.id)}
                      >
                        {mine && !canEdit ? "Withdraw" : "Reject"}
                      </Button>
                    )}
                    {canEdit && (
                      <Button
                        size="sm"
                        disabled={accept.isPending}
                        onClick={() => accept.mutate(s.id)}
                      >
                        Accept
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {canSuggest && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
          className="space-y-2"
        >
          <textarea
            aria-label="Suggest a translation"
            rows={2}
            placeholder="Suggest a translation…"
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="w-full resize-none rounded border border-input bg-card px-2.5 py-2 text-sm outline-none focus:border-primary"
          />
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={add.isPending || !text.trim()}>
              Suggest
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Issue links for a string: any tracker URL, plus a one-click issue in the project's connected repository. */
export function IssuesPanel({
  keyId,
  projectId,
  locale,
  canEdit,
}: {
  keyId: string;
  projectId: string;
  locale: string;
  canEdit: boolean;
}) {
  const { current } = useTenant();
  const qc = useQueryClient();
  const orgId = current!.id;
  const key = tenantKey("key-issues", orgId, keyId);
  const { data = [], isLoading } = useQuery({
    queryKey: key,
    queryFn: () => fetchKeyIssues(keyId),
  });
  const repo = useQuery({
    queryKey: tenantKey("project-repo", orgId, projectId),
    queryFn: () => fetchProjectRepo(projectId),
  });
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const fail = (e: unknown) => toast.error(errorMessage(e));
  const link = useMutation({
    mutationFn: () => linkKeyIssue(keyId, url),
    onSuccess: async () => {
      setUrl("");
      await refresh();
    },
    onError: fail,
  });
  const unlink = useMutation({ mutationFn: unlinkKeyIssue, onSuccess: refresh, onError: fail });
  const create = useMutation({
    mutationFn: () =>
      createKeyIssueFn({ data: { keyId, locale, ...(note.trim() ? { note } : {}) } }),
    onSuccess: async () => {
      setNote("");
      toast.success("Issue created and linked");
      await refresh();
    },
    onError: fail,
  });
  const canCreate = canEdit && repo.data?.status === "connected";
  return (
    <div className="space-y-3">
      {isLoading ? (
        <p className="text-xs text-muted-foreground">Loading issues…</p>
      ) : data.length === 0 ? (
        <p className="text-xs text-muted-foreground">No linked issues.</p>
      ) : (
        <ul className="space-y-2">
          {data.map((i) => (
            <li key={i.id} className="panel flex items-center justify-between gap-2 p-2.5 text-sm">
              <a
                href={i.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-w-0 items-center gap-1.5 text-primary hover:underline"
              >
                <ExternalLink className="size-3 shrink-0" />
                <span className="truncate">{i.title || i.url}</span>
              </a>
              {canEdit && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Unlink ${i.title || i.url}`}
                  onClick={() => unlink.mutate(i.id)}
                >
                  <Trash2 className="size-3" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            link.mutate();
          }}
          className="flex gap-2"
        >
          <input
            aria-label="Issue URL"
            placeholder="https://github.com/org/repo/issues/12"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="h-9 min-w-0 flex-1 rounded border border-input bg-card px-2.5 text-sm outline-none focus:border-primary"
          />
          <Button type="submit" size="sm" disabled={link.isPending || !url.trim()}>
            Link
          </Button>
        </form>
      )}
      {canEdit && (
        <TrackerIssueForm
          key={JSON.stringify([orgId, keyId, locale])}
          orgId={orgId}
          keyId={keyId}
          locale={locale}
          onLinked={() => void refresh()}
        />
      )}
      {canCreate && (
        <div className="space-y-2 border-t border-border pt-3">
          <textarea
            aria-label="Issue note"
            rows={2}
            placeholder="Optional note for the new issue…"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full resize-none rounded border border-input bg-card px-2.5 py-2 text-sm outline-none focus:border-primary"
          />
          <div className="flex justify-end">
            <Button
              size="sm"
              variant="outline"
              disabled={create.isPending}
              onClick={() => create.mutate()}
            >
              Create issue in {repo.data!.repo}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function CommentsPanel({
  keyId,
  locale,
  canComment,
}: {
  keyId: string;
  locale: string;
  canComment: boolean;
}) {
  const { current, userId, can } = useTenant();
  const qc = useQueryClient();
  const orgId = current!.id;
  const key = tenantKey("comments", orgId, keyId, locale);
  const { data = [], isLoading } = useQuery({
    queryKey: key,
    queryFn: () => fetchComments(keyId, locale),
  });
  const members = useQuery({
    queryKey: tenantKey("members", orgId),
    queryFn: () => fetchMembers(orgId),
  });
  const [body, setBody] = useState("");
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const post = useMutation({
    mutationFn: () =>
      addComment(orgId, keyId, locale, body, extractMentions(body, members.data ?? [])),
    onSuccess: async () => {
      setBody("");
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const save = useMutation({
    mutationFn: () => editComment(editing!.id, editing!.body),
    onSuccess: async () => {
      setEditing(null);
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: deleteComment,
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const name = (id: string) => members.data?.find((m) => m.user_id === id);
  return (
    <div className="space-y-3">
      {isLoading ? (
        <p className="text-xs text-muted-foreground">Loading comments…</p>
      ) : data.length === 0 ? (
        <p className="text-xs text-muted-foreground">No comments yet.</p>
      ) : (
        <ul className="space-y-2">
          {data.map((c) => (
            <li key={c.id} className="panel p-2.5 text-sm">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  {name(c.author_id)?.display_name ?? name(c.author_id)?.email ?? "Member"}
                </span>
                <span>
                  {relativeTime(c.created_at)}
                  {c.edited_at ? " · edited" : ""}
                </span>
              </div>
              {editing?.id === c.id ? (
                <div className="mt-1 space-y-1.5">
                  <textarea
                    aria-label="Edit comment"
                    rows={2}
                    value={editing.body}
                    onChange={(e) => setEditing({ id: c.id, body: e.target.value })}
                    className="w-full resize-none rounded border border-input bg-card px-2 py-1.5 text-sm"
                  />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                    <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}>
                      Save
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="mt-1 whitespace-pre-wrap break-words">{c.body}</p>
                  <TranslateInline text={c.body} />
                </>
              )}
              {editing?.id !== c.id && (c.author_id === userId || can(["owner", "admin"])) && (
                <div className="mt-1 flex justify-end gap-1">
                  {c.author_id === userId && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setEditing({ id: c.id, body: c.body })}
                    >
                      Edit
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Delete comment"
                    onClick={() => remove.mutate(c.id)}
                  >
                    <Trash2 className="size-3" />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canComment && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            post.mutate();
          }}
          className="space-y-2"
        >
          <textarea
            aria-label="Write a comment"
            rows={2}
            placeholder="Write a comment… use @name to notify a teammate"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className="w-full resize-none rounded border border-input bg-card px-2.5 py-2 text-sm outline-none focus:border-primary"
          />
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={post.isPending || !body.trim()}>
              Comment
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function AssetPanel({
  keyId,
  projectId,
  canEdit,
}: {
  keyId: string;
  projectId: string;
  canEdit: boolean;
}) {
  const { current } = useTenant();
  const qc = useQueryClient();
  const orgId = current!.id;
  const key = tenantKey("assets", orgId, keyId);
  const fileRef = useRef<HTMLInputElement>(null);
  const { data = [] } = useQuery({ queryKey: key, queryFn: () => fetchAssets(keyId) });
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const storage = useQuery({
    queryKey: tenantKey("storage-available", orgId),
    queryFn: fetchStorageAvailable,
    staleTime: Infinity,
  });
  const available = storage.data === true;
  const upload = useMutation({
    mutationFn: (f: File) => uploadAsset(orgId, projectId, keyId, f),
    onSuccess: async () => {
      await refresh();
      toast.success("Screenshot added");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: deleteAsset,
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="flex w-32 shrink-0 flex-col gap-1.5">
      {data.length === 0 && (
        <div className="grid h-20 place-items-center rounded border border-dashed border-border text-[10px] text-muted-foreground">
          No screenshot
        </div>
      )}
      {data.map((a) => (
        <div
          key={a.id}
          className="relative h-20 overflow-hidden rounded border border-border bg-card"
        >
          {a.url && (
            <img src={a.url} alt="Screenshot for this key" className="size-full object-cover" />
          )}
          {canEdit && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Remove screenshot"
              className="absolute right-0.5 top-0.5 size-6 bg-background/80"
              onClick={() => remove.mutate(a)}
            >
              <Trash2 className="size-3" />
            </Button>
          )}
        </div>
      ))}
      {canEdit && (
        <>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg"
            aria-label="Upload screenshot"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload.mutate(f);
              e.target.value = "";
            }}
          />
          <Button
            variant="ghost"
            size="sm"
            disabled={!available || upload.isPending}
            onClick={() => fileRef.current?.click()}
            className="rounded border border-border px-2 py-1 text-xs"
          >
            <ImagePlus className="size-3" /> Screenshot
          </Button>
          {!available && !storage.isLoading && (
            <p className="text-[10px] text-muted-foreground">Screenshots are not available yet.</p>
          )}
        </>
      )}
    </div>
  );
}

export { Pill };
