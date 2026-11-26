import { SavedViews } from "@/components/tms/SavedViews";
import { MoreMenu } from "@/components/tms/MoreMenu";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Upload,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { DataState } from "@/components/tms/DataState";
import { PageHeader, Pill, STATUS_META, Tokenized, type Status } from "@/components/tms/status";
import { AddKeyDialog } from "@/components/tms/editor/AddKeyDialog";
import { KeyEditor } from "@/components/tms/editor/KeyEditor";
import {
  BulkDialog,
  ExportDialog,
  ImportDialog,
  PreTranslateDialog,
  ReplaceDialog,
} from "@/components/tms/editor/FileDialogs";
import { tenantKey, useTenant } from "@/lib/tenant";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { fetchLocales, fetchProjects, type FileFormat } from "@/lib/projects/api";
import { useEnvironment } from "@/lib/projects/environment";
import {
  STATUS_PROGRESS,
  bulkReview,
  bulkSubmit,
  keyTags,
  listKeys,
  statusCounts,
  summarizeBulk,
  type KeyRow,
} from "@/lib/content/api";
import { aiTranslate, summarizeAi, type AiItem } from "@/lib/content/ai-translate-port";
import { supabase } from "@/integrations/supabase/client";
import { fetchAttentionCounts } from "@/lib/dashboard/attention";
import { isOn, param } from "@/lib/search";

const STATUSES: Status[] = ["untranslated", "draft", "ai", "review", "approved", "rejected"];

export const Route = createFileRoute("/_authenticated/strings")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    status?: Status;
    q?: string;
    project?: string;
    action?: "add" | "import" | "ai";
    locale?: string;
    env?: string;
    key?: string;
    outdated?: boolean;
  } => ({
    ...param("locale", search["locale"]),
    ...param("env", search["env"]),
    ...param("key", search["key"]),
    ...(isOn(search["outdated"]) ? { outdated: true } : {}),
    ...(["add", "import", "ai"].includes(search["action"] as string)
      ? { action: search["action"] as "add" | "import" | "ai" }
      : {}),
    ...(STATUSES.includes(search["status"] as Status)
      ? { status: search["status"] as Status }
      : {}),
    ...(typeof search["q"] === "string" && search["q"] ? { q: search["q"] } : {}),
    ...(typeof search["project"] === "string" && search["project"]
      ? { project: search["project"] }
      : {}),
  }),
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Strings Matrix · Bablefy Enterprise" },
      {
        name: "description",
        content: "Translation grid with per-language status, AI translate and approvals.",
      },
      { property: "og:title", content: "Strings Matrix · Bablefy Enterprise" },
      {
        property: "og:description",
        content: "Translation grid with per-language status, AI translate and approvals.",
      },
    ],
  }),
  component: StringsRoute,
});

/** A link with other filters starts the page afresh. */
function StringsRoute() {
  const search = Route.useSearch();
  return <StringsPage key={JSON.stringify(search)} />;
}

const PAGE = 50;
const NO_BULK = {
  count: null,
  items: [],
  ids: [],
  versions: [],
  capped: false,
  stale: 0,
  busy: false,
  progress: null,
};
const FILTERS: { id: "all" | Status; label: string }[] = [
  { id: "all", label: "All" },
  { id: "untranslated", label: "Untranslated" },
  { id: "draft", label: "Draft" },
  { id: "ai", label: "AI Translated" },
  { id: "review", label: "In Review" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
];

function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const storedProject = (orgId: string) => {
  try {
    return localStorage.getItem(`lokalize.project.${orgId}`);
  } catch {
    return null;
  }
};

function StringsPage() {
  const { current, hasPermission } = useTenant();
  const { env, setEnv, isDefault } = useEnvironment();
  const qc = useQueryClient();
  const orgId = current!.id;
  const initial = Route.useSearch();
  const [projectId, setProjectId] = useState<string | null>(
    () => initial.project ?? storedProject(orgId),
  );
  const [q, setQ] = useState(initial.q ?? "");
  const [filter, setFilter] = useState<"all" | Status>(initial.status ?? "all");
  const [hidden, setHidden] = useState<string[]>([]);
  const [outdated, setOutdated] = useState(initial.outdated ?? false);
  const [tag, setTag] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; locale?: string } | null>(null);
  const [dialog, setDialog] = useState<
    null | "add" | "import" | "export" | "pretranslate" | "replace" | "ai" | "submit" | "approve"
  >(null);
  const [bulk, setBulk] = useState<{
    count: number | null;
    items: AiItem[];
    ids: string[];
    versions: number[];
    /** More match than one bulk action takes. */
    capped: boolean;
    /** Left out of an approval because their source text changed. */
    stale: number;
    busy: boolean;
    progress: { done: number; total: number } | null;
  }>(NO_BULK);
  const search = useDebounced(q.trim());

  const projects = useQuery({
    queryKey: tenantKey("projects", orgId, "active"),
    queryFn: () => fetchProjects(orgId),
  });
  const project = projects.data?.find((p) => p.id === projectId) ?? projects.data?.[0];
  const pid = project?.id;
  const locales = useQuery({
    queryKey: tenantKey("project-locales", orgId, pid),
    enabled: !!pid,
    queryFn: () => fetchLocales(pid!),
  });
  const allTargets = useMemo(
    () => (locales.data ?? []).filter((l) => !l.is_source).map((l) => l.locale),
    [locales.data],
  );
  const targets = allTargets.filter((l) => !hidden.includes(l));
  // What the link asked for: its environment, one language, or one string to open.
  useEffect(() => {
    if (initial.env) setEnv(initial.env);
    if (!initial.key) return;
    void supabase
      .from("keys")
      .select("name")
      .eq("id", initial.key)
      .maybeSingle()
      .then(({ data }) => {
        if (data) setQ(data.name);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the link is read once
  }, []);
  const wantedLocale = useRef(initial.locale);
  useEffect(() => {
    const only = wantedLocale.current;
    if (!only || !allTargets.length) return;
    wantedLocale.current = undefined;
    if (allTargets.includes(only)) setHidden(allTargets.filter((l) => l !== only));
  }, [allTargets]);
  const oneLocale = targets.length === 1 ? targets[0]! : null;
  const sourceLocale = project?.source_locale ?? "en-US";

  const keysKey = tenantKey("keys", orgId, pid, env, filter, oneLocale, tag, search, outdated);
  const keys = useInfiniteQuery({
    queryKey: keysKey,
    enabled: !!pid,
    initialPageParam: null as { name: string; id: string } | null,
    queryFn: ({ pageParam }) =>
      listKeys({
        projectId: pid!,
        env,
        status: filter === "all" ? null : filter,
        locale: oneLocale,
        tag,
        q: search,
        outdated,
        after: pageParam,
        limit: PAGE,
      }),
    getNextPageParam: (last) =>
      last.length === PAGE
        ? { name: last[last.length - 1]!.name, id: last[last.length - 1]!.key_id }
        : undefined,
  });
  const counts = useQuery({
    queryKey: tenantKey("key-counts", orgId, pid, env, targets.join(",")),
    enabled: !!pid,
    queryFn: () => statusCounts(pid!, env, targets.length === allTargets.length ? null : targets),
  });
  const attention = useQuery({
    queryKey: tenantKey("dash-attention", orgId, pid, env),
    enabled: !!pid,
    queryFn: () => fetchAttentionCounts(orgId, pid!, env),
  });
  const outdatedCount = (attention.data ?? [])
    .filter((c) => targets.includes(c.locale))
    .reduce((n, c) => n + c.outdated, 0);
  const tags = useQuery({
    queryKey: tenantKey("key-tags", orgId, pid, env),
    enabled: !!pid,
    queryFn: () => keyTags(pid!, env),
  });
  const rows = keys.data?.pages.flat() ?? [];
  const editing = open ? rows.find((r) => r.key_id === open.id) : undefined;
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["keys", orgId] }),
      qc.invalidateQueries({ queryKey: ["key-counts", orgId] }),
      qc.invalidateQueries({ queryKey: ["dash-attention", orgId] }),
      qc.invalidateQueries({ queryKey: ["key-tags", orgId] }),
      qc.invalidateQueries({ queryKey: ["projects", orgId] }),
    ]);
  const total = Object.values(counts.data ?? {}).reduce((a, b) => a + b, 0);

  const copy = (name: string) => {
    navigator.clipboard?.writeText(name);
    toast("Key copied");
  };
  const pickProject = (id: string) => {
    setProjectId(id);
    setHidden([]);
    setTag(null);
    try {
      localStorage.setItem(`lokalize.project.${orgId}`, id);
    } catch {
      /* optional */
    }
  };

  // Collect every translation matching the current filters for a given status, capped at the bulk limit.
  async function collect(status: Status) {
    const found: { id: string; version: number; item: AiItem }[] = [];
    let stale = 0;
    let after: { name: string; id: string } | null = null;
    for (;;) {
      const page = await listKeys({
        projectId: pid!,
        env,
        status,
        locale: oneLocale,
        tag,
        q: search,
        outdated,
        after,
        limit: 200,
      });
      for (const r of page)
        for (const l of targets) {
          const c = r.translations[l];
          if (c?.status !== status) continue;
          // A translation of source text that has since changed is approved one at a time, never in bulk.
          if (status === "review" && c.outdated) stale++;
          else found.push({ id: c.id, version: c.version, item: { keyId: r.key_id, locale: l } });
        }
      if (page.length < 200 || found.length > 1000) break;
      after = { name: page[page.length - 1]!.name, id: page[page.length - 1]!.key_id };
    }
    const capped = found.length > 1000;
    const picked = found.slice(0, 1000);
    return {
      ids: picked.map((f) => f.id),
      versions: picked.map((f) => f.version),
      items: picked.map((f) => f.item),
      capped,
      stale,
    };
  }
  const [aiNote, setAiNote] = useState("");
  // A link from the getting-started checklist can ask for a dialog to be open on arrival (once, when ready).
  const wanted = useRef(initial.action);
  useEffect(() => {
    if (!wanted.current || !pid || locales.isLoading) return;
    const action = wanted.current;
    wanted.current = undefined;
    if (action === "ai") void openBulk("ai");
    else setDialog(action);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, when the page can act on the request
  }, [pid, locales.isLoading]);
  async function openBulk(kind: "ai" | "submit" | "approve") {
    setBulk(NO_BULK);
    setAiNote("");
    setDialog(kind);
    try {
      const found = await collect(
        kind === "ai" ? "untranslated" : kind === "submit" ? "draft" : "review",
      );
      setBulk({ ...found, count: found.ids.length, busy: false, progress: null });
    } catch (e) {
      toast.error(errorMessage(e));
      setDialog(null);
    }
  }
  async function runBulk() {
    setBulk((b) => ({ ...b, busy: true }));
    try {
      if (dialog === "ai") {
        const r = summarizeAi(
          await aiTranslate({
            projectId: pid!,
            env,
            items: bulk.items,
            context: aiNote,
            onProgress: (done, total) => setBulk((b) => ({ ...b, progress: { done, total } })),
          }),
        );
        toast.success(
          `AI translated ${r.translated} strings${r.failed.length ? `, ${r.failed.length} failed` : ""}`,
        );
      } else {
        const r = summarizeBulk(
          dialog === "submit"
            ? await bulkSubmit(bulk.ids)
            : await bulkReview(bulk.ids, "approve", null, bulk.versions),
        );
        toast.success(
          `${dialog === "submit" ? "Submitted" : "Approved"} ${r.ok} translations${r.failed.length ? `, ${r.failed.length} failed: ${r.failed[0]!.error}` : ""}`,
        );
      }
      setDialog(null);
      await refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBulk((b) => ({ ...b, busy: false, progress: null }));
    }
  }

  async function rowAi(r: KeyRow) {
    const items = targets
      .filter((l) => r.translations[l]?.status === "untranslated")
      .map((l) => ({ keyId: r.key_id, locale: l }));
    if (!items.length) {
      toast("Nothing to translate for this key");
      return;
    }
    try {
      const s = summarizeAi(await aiTranslate({ projectId: pid!, env, items }));
      if (s.failed.length) toast.error(s.failed[0]!.error ?? "AI translation failed");
      else toast.success(`AI translated ${r.name}`);
      await refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }
  async function rowApprove(r: KeyRow) {
    const waiting = targets.map((l) => r.translations[l]).filter((c) => c?.status === "review");
    const fresh = waiting.filter((c) => !c!.outdated);
    if (!fresh.length) {
      toast(
        waiting.length
          ? "The source text changed. Open the string and compare before approving."
          : "Nothing is waiting for review on this key",
      );
      return;
    }
    try {
      const s = summarizeBulk(
        await bulkReview(
          fresh.map((c) => c!.id),
          "approve",
          null,
          fresh.map((c) => c!.version),
        ),
      );
      if (s.failed.length) toast.error(s.failed[0]!.error ?? "Approval failed");
      else toast.success(`Approved ${r.name}`);
      await refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  const noProjects = !projects.isLoading && !projects.error && (projects.data?.length ?? 0) === 0;
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Strings"
        subtitle={
          project
            ? `${project.name} · ${env}${isDefault ? ` · ${project.key_count.toLocaleString()} keys` : ""}`
            : "Choose a project"
        }
        actions={
          <>
            {hasPermission("keys.manage") && pid && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDialog("add")}
                className="rounded border border-border bg-card px-2.5 py-1 text-xs hover:bg-accent"
              >
                <Plus className="size-3.5" /> Add Key
              </Button>
            )}
            {hasPermission("files.import") && pid && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDialog("import")}
                className="rounded border border-border bg-card px-2.5 py-1 text-xs hover:bg-accent"
              >
                <Upload className="size-3.5" /> Import
              </Button>
            )}
            {hasPermission("files.export") && pid && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDialog("export")}
                className="rounded border border-border bg-card px-2.5 py-1 text-xs hover:bg-accent"
              >
                <Download className="size-3.5" /> Export
              </Button>
            )}
            {pid && (
              <MoreMenu
                items={[
                  ...(hasPermission("translations.edit")
                    ? [
                        {
                          label: "Pre-translate",
                          onSelect: () => setDialog("pretranslate") as void,
                        },
                        { label: "Find & replace", onSelect: () => setDialog("replace") as void },
                        { label: "Submit drafts", onSelect: () => void openBulk("submit") },
                      ]
                    : []),
                  ...(hasPermission("translations.approve")
                    ? [{ label: "Approve reviewed", onSelect: () => void openBulk("approve") }]
                    : []),
                ]}
              />
            )}
            {hasPermission("translations.ai") && pid && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => openBulk("ai")}
                className="flex items-center gap-1 rounded border border-ai/40 bg-ai/15 px-2.5 py-1 text-xs text-ai hover:bg-ai/25"
              >
                <Sparkles className="size-3.5" /> Bulk AI Translate
              </Button>
            )}
          </>
        }
      />
      {noProjects ? (
        <div className="p-5 lg:p-8">
          <DataState
            isEmpty
            emptyTitle="No projects yet"
            emptyDescription="A project holds your strings and the languages you translate them into."
            emptyAction={
              hasPermission("projects.create") ? (
                <Button asChild>
                  <Link to="/projects" search={{ new: true }}>
                    Create a project
                  </Link>
                </Button>
              ) : undefined
            }
          >
            {null}
          </DataState>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-4 lg:px-8">
            <select
              aria-label="Project"
              value={pid ?? ""}
              onChange={(e) => pickProject(e.target.value)}
              className="h-7 rounded border border-border bg-card px-2 text-xs"
            >
              {(projects.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <SavedViews
              current={{ projectId: pid ?? null, q, status: filter, tag, hidden }}
              onApply={(f) => {
                if (f.projectId) setProjectId(f.projectId);
                setQ(f.q ?? "");
                setFilter((f.status as "all" | Status | undefined) ?? "all");
                setTag(f.tag ?? null);
                setHidden(f.hidden ?? []);
              }}
            />
            <div className="flex w-64 items-center gap-2 rounded border border-border bg-card px-2 py-1">
              <Search className="size-3.5 text-muted-foreground" />
              <input
                aria-label="Filter keys or values"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Filter keys or values"
                className="flex-1 bg-transparent text-xs outline-none"
              />
            </div>
            <div className="flex items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 text-xs">
              <span className="rounded bg-secondary px-1.5 py-0.5 font-mono uppercase">
                {sourceLocale}
              </span>
              <span className="text-muted-foreground">➔</span>
              {allTargets.map((l) => (
                <Button
                  variant="ghost"
                  size="sm"
                  key={l}
                  aria-pressed={!hidden.includes(l)}
                  onClick={() =>
                    setHidden((h) =>
                      h.includes(l)
                        ? h.filter((x) => x !== l)
                        : h.length < allTargets.length - 1
                          ? [...h, l]
                          : h,
                    )
                  }
                  className={cn(
                    "rounded px-1.5 py-0.5 font-mono uppercase",
                    !hidden.includes(l)
                      ? "bg-primary/15 text-primary"
                      : "text-muted-foreground line-through",
                  )}
                >
                  {l}
                </Button>
              ))}
            </div>
            <div className="h-4 w-px bg-border" />
            {FILTERS.map((f) => (
              <Button
                variant="ghost"
                size="sm"
                key={f.id}
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={cn(
                  "flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs",
                  filter === f.id
                    ? f.id === "all"
                      ? "border-primary/50 bg-primary/15 text-primary"
                      : cn(STATUS_META[f.id].bg, STATUS_META[f.id].text)
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {f.label}
                <span className="opacity-70">
                  {f.id === "all" ? total : (counts.data?.[f.id] ?? 0)}
                </span>
              </Button>
            ))}
            {(outdated || outdatedCount > 0) && (
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={outdated}
                title="Translations whose source text changed afterwards"
                onClick={() => setOutdated((o) => !o)}
                className={cn(
                  "flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs",
                  outdated
                    ? "border-warning/50 bg-warning/15 text-warning"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                Outdated
                <span className="opacity-70">{outdatedCount}</span>
              </Button>
            )}
            {(tags.data?.length ?? 0) > 0 && <div className="h-4 w-px bg-border" />}
            {(tags.data ?? []).map((t) => (
              <Button
                variant="ghost"
                size="sm"
                key={t}
                aria-pressed={tag === t}
                onClick={() => setTag(tag === t ? null : t)}
                className={cn(
                  "rounded border px-2 py-0.5 text-xs",
                  tag === t
                    ? "border-foreground/40 bg-accent text-foreground"
                    : "border-dashed border-border text-muted-foreground hover:text-foreground",
                )}
              >
                # {t}
              </Button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <DataState
              isLoading={projects.isLoading || keys.isLoading}
              error={(projects.error ?? keys.error) as Error | null}
              onRetry={() => {
                projects.refetch();
                keys.refetch();
              }}
            >
              <table className="w-full border-collapse text-sm md:min-w-[820px]">
                <thead className="sticky top-0 z-10 bg-background text-left text-xs uppercase text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="px-5 py-4 font-medium">Key</th>
                    <th className="px-4 py-4 font-medium">Source · {sourceLocale}</th>
                    <th className="hidden px-4 py-4 font-medium md:table-cell">Targets</th>
                    <th className="hidden px-4 py-4 font-medium lg:table-cell">Modified / Tags</th>
                    <th className="hidden px-5 py-4 text-right font-medium md:table-cell">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.key_id}
                      onClick={() => setOpen({ id: r.key_id })}
                      className={cn(
                        "cursor-pointer border-b border-border/70 hover:bg-card",
                        open?.id === r.key_id && "bg-card",
                      )}
                    >
                      <td className="px-5 py-4 align-top">
                        <div className="flex items-center gap-1.5">
                          <code className="font-mono text-xs text-foreground">{r.name}</code>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Copy key ${r.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              copy(r.name);
                            }}
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <Copy className="size-3" />
                          </Button>
                          {r.context && (
                            <span
                              title={r.context}
                              className="flex items-center gap-0.5 rounded bg-secondary px-1 text-xs text-muted-foreground"
                            >
                              <ImageIcon className="size-2.5" />
                            </span>
                          )}
                        </div>
                        {/* On a phone the progress columns are folded into the row; tapping the row opens the string. */}
                        <div
                          className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 md:hidden"
                          aria-hidden
                        >
                          {targets.map((l) => {
                            const st = r.translations[l]?.status ?? "untranslated";
                            return (
                              <span
                                key={l}
                                className="inline-flex items-center gap-1 font-mono text-[11px] uppercase text-muted-foreground"
                              >
                                <span
                                  className={cn("size-1.5 rounded-full", STATUS_META[st].dot)}
                                />
                                {l} {STATUS_PROGRESS[st]}%
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td className="max-w-xs px-4 py-4 align-top text-foreground/90">
                        <Tokenized text={r.source_text} />
                      </td>
                      <td className="hidden px-4 py-4 align-top md:table-cell">
                        <div className="flex gap-2">
                          {targets.map((l) => {
                            const s = r.translations[l]?.status ?? "untranslated";
                            const m = STATUS_META[s];
                            const pct = STATUS_PROGRESS[s];
                            return (
                              <button
                                key={l}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpen({ id: r.key_id, locale: l });
                                }}
                                title={`${l}: ${m.label}`}
                                aria-label={`${l}: ${m.label}`}
                                className={cn(
                                  "w-14 text-left transition-opacity",
                                  filter !== "all" && s !== filter && "opacity-30",
                                )}
                              >
                                <div className="flex justify-between font-mono text-xs">
                                  <span className="uppercase text-muted-foreground">{l}</span>
                                  <span className={m.text}>{pct}%</span>
                                </div>
                                <div className="mt-0.5 h-1 rounded bg-secondary">
                                  <div
                                    className={cn("h-1 rounded", m.bar)}
                                    style={{ width: `${Math.max(pct, 6)}%` }}
                                  />
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </td>
                      <td className="hidden px-4 py-4 align-top lg:table-cell">
                        <div className="text-xs text-muted-foreground">
                          {new Date(r.updated_at).toLocaleDateString()}
                        </div>
                        <div className="mt-1 flex gap-1">
                          {r.tags.map((t) => (
                            <Pill key={t}>{t}</Pill>
                          ))}
                        </div>
                      </td>
                      <td className="hidden px-5 py-4 align-top md:table-cell">
                        <div
                          className="flex justify-end gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <IconBtn
                            label="Edit"
                            hint="Open this string"
                            onClick={() => setOpen({ id: r.key_id })}
                          >
                            <Pencil className="size-3" />
                          </IconBtn>
                          {hasPermission("translations.ai") && (
                            <IconBtn
                              label="AI"
                              hint="Translate the empty languages of this string with AI"
                              className="text-ai"
                              onClick={() => rowAi(r)}
                            >
                              <Wand2 className="size-3" />
                            </IconBtn>
                          )}
                          {hasPermission("translations.approve") &&
                            targets.some((l) => r.translations[l]?.status === "review") && (
                              <IconBtn
                                label="Approve"
                                hint="Approve the translations waiting for review"
                                className="text-success"
                                onClick={() => rowApprove(r)}
                              >
                                <Check className="size-3" />
                              </IconBtn>
                            )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!rows.length && (
                    <tr>
                      <td colSpan={5} className="py-16 text-center text-muted-foreground">
                        {filter !== "all" || tag || search || outdated
                          ? "No strings match these filters."
                          : "No keys yet. Add a key or import a file to get started."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              {keys.hasNextPage && (
                <div className="p-4 text-center">
                  <Button
                    variant="outline"
                    disabled={keys.isFetchingNextPage}
                    onClick={() => keys.fetchNextPage()}
                  >
                    Load more
                  </Button>
                </div>
              )}
            </DataState>
          </div>
        </>
      )}
      <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent
          side="right"
          className="w-full gap-0 overflow-y-auto border-border bg-background p-0 sm:max-w-[620px] [&>button]:hidden"
        >
          {editing && pid && (
            <KeyEditor
              key={editing.key_id}
              row={editing}
              projectId={pid}
              sourceLocale={sourceLocale}
              locales={targets}
              env={env}
              {...(open?.locale ? { initialLocale: open.locale } : {})}
              {...(rows.length > 1
                ? {
                    position: {
                      index: rows.findIndex((r) => r.key_id === editing.key_id),
                      total: rows.length,
                    },
                    onNavigate: (delta: -1 | 1, locale: string) => {
                      const at = rows.findIndex((r) => r.key_id === editing.key_id);
                      const next = rows[at + delta];
                      if (next) setOpen({ id: next.key_id, locale });
                    },
                  }
                : {})}
              onClose={() => setOpen(null)}
              onChanged={refresh}
            />
          )}
        </SheetContent>
      </Sheet>
      {pid && (
        <>
          <AddKeyDialog
            open={dialog === "add"}
            onOpenChange={(o) => !o && setDialog(null)}
            projectId={pid}
          />
          <ImportDialog
            open={dialog === "import"}
            onOpenChange={(o) => !o && setDialog(null)}
            projectId={pid}
            env={env}
            locales={[sourceLocale, ...allTargets]}
            format={project!.format as FileFormat}
            onImported={refresh}
          />
          <PreTranslateDialog
            open={dialog === "pretranslate"}
            onOpenChange={(o) => !o && setDialog(null)}
            projectId={pid}
            env={env}
            locales={allTargets}
            onDone={refresh}
          />
          <ReplaceDialog
            open={dialog === "replace"}
            onOpenChange={(o) => !o && setDialog(null)}
            projectId={pid}
            env={env}
            locales={allTargets}
            onDone={refresh}
          />
          <ExportDialog
            open={dialog === "export"}
            onOpenChange={(o) => !o && setDialog(null)}
            projectId={pid}
            env={env}
            locales={[sourceLocale, ...allTargets]}
            format={project!.format as FileFormat}
          />
          <BulkDialog
            open={dialog === "ai" || dialog === "submit" || dialog === "approve"}
            onOpenChange={(o) => !o && !bulk.busy && setDialog(null)}
            busy={bulk.busy}
            progress={bulk.progress}
            count={bulk.count}
            onConfirm={runBulk}
            {...(dialog === "ai" ? { note: aiNote, onNoteChange: setAiNote } : {})}
            title={
              dialog === "ai"
                ? "Translate with AI"
                : dialog === "submit"
                  ? "Submit drafts for review"
                  : "Approve reviewed translations"
            }
            noun={
              dialog === "ai"
                ? "untranslated strings"
                : dialog === "submit"
                  ? "drafts"
                  : "translations in review"
            }
            action={dialog === "ai" ? "Translate" : dialog === "submit" ? "Submit" : "Approve"}
            detail={
              (bulk.capped ? "Only the first 1,000 are taken; run it again for the rest. " : "") +
              (dialog === "ai"
                ? "Existing translations are never overwritten. Translation memory is used first; the rest consume MT credits."
                : dialog === "submit"
                  ? "They move to In Review for approval."
                  : `Items with blocking QA errors, or that you authored, are skipped and listed.${bulk.stale ? ` ${bulk.stale} outdated ${bulk.stale === 1 ? "translation is" : "translations are"} left out: review those one at a time.` : ""}`)
            }
          />
        </>
      )}
    </div>
  );
}

/** An action in a table row: an icon with a tooltip on laptops, icon and word on wide screens. */
function IconBtn({
  children,
  label,
  hint,
  onClick,
  className,
}: {
  children: React.ReactNode;
  label: string;
  hint?: string | undefined;
  onClick: () => void;
  className?: string | undefined;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={onClick}
      aria-label={label}
      title={hint ?? label}
      className={cn(
        "flex items-center gap-1 rounded border border-border bg-card px-2 py-2 text-xs hover:bg-accent",
        className,
      )}
    >
      {children}
      <span className="hidden 2xl:inline">{label}</span>
    </Button>
  );
}
