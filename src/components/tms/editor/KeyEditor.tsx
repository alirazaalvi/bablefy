import { LayoutPreview } from "./LayoutPreview";
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronDown, ChevronUp, Pencil, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { SheetTitle } from "@/components/ui/sheet";
import { ReviewPanel, SourceCheckPanel } from "@/components/tms/editor/AiPanels";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { ScrollFade } from "@/components/tms/ScrollFade";
import { Pill, STATUS_META, StatusBadge, Tokenized } from "@/components/tms/status";
import { AddKeyDialog } from "@/components/tms/editor/AddKeyDialog";
import {
  AiPanel,
  AssetPanel,
  CommentsPanel,
  HistoryPanel,
  IssuesPanel,
  SuggestionsPanel,
  QaPanel,
  TmPanel,
} from "@/components/tms/editor/panels";
import { useTenant } from "@/lib/tenant";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import {
  VersionConflict,
  reviewTranslation,
  saveTranslation,
  type KeyRow,
} from "@/lib/content/api";
import type { EnvironmentName } from "@/lib/projects/api";
import { isRtl } from "@/lib/locales";
import { aiTranslate, summarizeAi } from "@/lib/content/ai-translate-port";

/** ⌘ on Apple devices, Ctrl elsewhere, for the shortcut hints. */
const MOD =
  typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform) ? "⌘" : "Ctrl";

interface Props {
  row: KeyRow;
  projectId: string;
  sourceLocale: string;
  locales: string[];
  env: EnvironmentName;
  initialLocale?: string;
  /** Where this string is in the list, so the editor can offer the previous and next one. */
  position?: { index: number; total: number };
  /** Moves to the previous (-1) or next (1) string, keeping the language being worked on. */
  onNavigate?: (delta: -1 | 1, locale: string) => void;
  onClose: () => void;
  onChanged: () => void;
}

/** Editor drawer: per-locale translation, review decisions, QA, translation memory, AI, history and comments (CNT-2..CNT-8). */
export function KeyEditor({
  row,
  projectId,
  sourceLocale,
  locales,
  env,
  initialLocale,
  position,
  onNavigate,
  onClose,
  onChanged,
}: Props) {
  const { hasPermission } = useTenant();
  const [locale, setLocale] = useState(
    initialLocale && locales.includes(initialLocale) ? initialLocale : (locales[0] ?? ""),
  );
  const [editKey, setEditKey] = useState(false);
  const canManageKeys = hasPermission("keys.manage");
  const go = (delta: -1 | 1) => {
    if (!position || !onNavigate) return;
    if (delta < 0 ? position.index > 0 : position.index < position.total - 1)
      onNavigate(delta, locale);
  };
  return (
    <div
      className="flex flex-col"
      onKeyDown={(e) => {
        // Alt + arrow moves between strings without leaving the keyboard.
        if (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
          e.preventDefault();
          go(e.key === "ArrowDown" ? 1 : -1);
        }
      }}
    >
      <div className="flex items-start gap-3 border-b border-border p-4">
        <div className="flex-1">
          <SheetTitle className="font-mono text-sm">{row.name}</SheetTitle>
          <p className="mt-1 text-sm text-foreground/90">
            <Tokenized text={row.source_text} />
          </p>
          {row.context && <p className="mt-1 text-xs text-muted-foreground">{row.context}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {row.tags.map((t) => (
              <Pill key={t}>{t}</Pill>
            ))}
            {row.plural && <Pill>ICU plural</Pill>}
            {canManageKeys && (
              <Button
                variant="ghost"
                size="sm"
                aria-label="Edit key"
                onClick={() => setEditKey(true)}
                className="h-6 px-1.5 text-xs"
              >
                <Pencil className="size-3" /> Edit key
              </Button>
            )}
          </div>
        </div>
        <AssetPanel keyId={row.key_id} projectId={projectId} canEdit={canManageKeys} />
        {position && onNavigate && (
          <div className="flex items-center gap-0.5" role="group" aria-label="Move between strings">
            <Button
              variant="ghost"
              size="sm"
              aria-label="Previous string"
              title={`Previous string (Alt+↑)`}
              disabled={position.index <= 0}
              onClick={() => go(-1)}
              className="size-7 p-0"
            >
              <ChevronUp className="size-4" />
            </Button>
            <span className="min-w-12 text-center text-xs tabular-nums text-muted-foreground">
              {position.index + 1} / {position.total}
            </span>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Next string"
              title={`Next string (Alt+↓)`}
              disabled={position.index >= position.total - 1}
              onClick={() => go(1)}
              className="size-7 p-0"
            >
              <ChevronDown className="size-4" />
            </Button>
          </div>
        )}
        <Button
          variant="ghost"
          size="sm"
          aria-label="Close editor"
          onClick={onClose}
          className="rounded p-1 text-muted-foreground hover:bg-accent"
        >
          <X className="size-4" />
        </Button>
      </div>
      <Tabs value={locale} onValueChange={setLocale} className="border-b border-border p-4">
        <TabsList className="h-8 bg-card">
          {locales.map((l) => (
            <TabsTrigger key={l} value={l} className="h-6 gap-1.5 text-xs">
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  STATUS_META[row.translations[l]?.status ?? "untranslated"].dot,
                )}
              />
              {l.toUpperCase()}
            </TabsTrigger>
          ))}
        </TabsList>
        {locales.map((l) => (
          <TabsContent key={l} value={l} className="mt-3">
            <LocalePane
              row={row}
              locale={l}
              projectId={projectId}
              sourceLocale={sourceLocale}
              env={env}
              onChanged={onChanged}
            />
          </TabsContent>
        ))}
      </Tabs>
      <AddKeyDialog
        open={editKey}
        onOpenChange={setEditKey}
        editing={{
          id: row.key_id,
          name: row.name,
          source_text: row.source_text,
          max_length: row.max_length,
          tags: row.tags,
          plural: row.plural,
          context: row.context,
        }}
      />
    </div>
  );
}

/** The version number in a saved translation row, when the server returned one. */
const versionOf = (row: unknown): number | null => {
  const v = (row as { version?: unknown } | null)?.version;
  return typeof v === "number" ? v : null;
};

function LocalePane({
  row,
  locale,
  projectId,
  sourceLocale,
  env,
  onChanged,
}: {
  row: KeyRow;
  locale: string;
  projectId: string;
  sourceLocale: string;
  env: EnvironmentName;
  onChanged: () => void;
}) {
  const { hasPermission } = useTenant();
  const cell = row.translations[locale];
  const [value, setValue] = useState(cell?.value ?? "");
  const [conflict, setConflict] = useState<VersionConflict | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  // The version the server gave back for our own last change. The list takes a moment to reload; until it does, acting
  // on the old version would be rejected as a conflict with ourselves (Save draft, then straight away Submit).
  const [ownVersion, setOwnVersion] = useState<number | null>(null);
  useEffect(() => {
    setValue(cell?.value ?? "");
    setConflict(null);
    setOwnVersion(null);
  }, [cell?.id, cell?.version, cell?.value]);
  const version = ownVersion ?? cell?.version ?? null;

  const canEdit = hasPermission("translations.edit");
  const canApprove = hasPermission("translations.approve");
  const canAi = hasPermission("translations.ai");
  const status = cell?.status ?? "untranslated";
  const placeholders = row.source_text.match(/\{[^}]+\}/g) ?? [];
  const missing = placeholders.filter((t) => !value.includes(t));
  const over = row.max_length !== null && value.length > row.max_length;

  const done = (msg: string) => {
    toast.success(msg);
    setConflict(null);
    setRejecting(false);
    setReason("");
    onChanged();
  };
  const fail = (e: unknown) => {
    if (e instanceof VersionConflict) setConflict(e);
    else toast.error(errorMessage(e));
  };
  const save = useMutation({
    mutationFn: (submit: boolean) => saveTranslation(row.key_id, locale, value, version, submit),
    onSuccess: (d, submit) => {
      setOwnVersion(versionOf(d));
      done(submit ? "Submitted for review" : "Draft saved");
    },
    onError: fail,
  });
  const ai = useMutation({
    mutationFn: async () =>
      summarizeAi(
        await aiTranslate({
          projectId,
          env,
          items: [{ keyId: row.key_id, locale }],
          context: "",
          onProgress: () => {},
        }),
      ),
    onSuccess: (r) => {
      if (r.failed.length) toast.error(r.failed[0]!.error ?? "AI translation failed");
      else toast.success("Translated with AI. Review it, then submit.");
      onChanged();
    },
    onError: fail,
  });
  const decide = useMutation({
    mutationFn: (d: "approve" | "reject") =>
      reviewTranslation(cell!.id, d, d === "reject" ? reason : null, version),
    onSuccess: (r, d) => {
      setOwnVersion(versionOf(r));
      done(d === "approve" ? "Translation approved" : "Translation rejected");
    },
    onError: fail,
  });
  const forceSave = () => {
    if (conflict?.latest)
      saveTranslation(row.key_id, locale, value, conflict.latest.version, false)
        .then(() => done("Draft saved"))
        .catch(fail);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <StatusBadge status={status} />
        <span className="font-mono text-xs text-muted-foreground">{locale}</span>
      </div>
      {cell?.outdated && (
        <p className="rounded border border-warning/40 bg-warning/10 px-2 py-1.5 text-xs text-warning">
          The source text changed after this translation was written. Review it before approving.
        </p>
      )}
      {conflict && (
        <div role="alert" className="rounded border border-danger/40 bg-danger/10 p-2.5 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-danger">
            <AlertTriangle className="size-3.5" />
            {conflict.message}
          </div>
          {conflict.latest && (
            <p className="mt-1">
              Latest saved version:{" "}
              <span className="font-mono">{conflict.latest.value || "(empty)"}</span>
            </p>
          )}
          <div className="mt-2 flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setValue(conflict.latest?.value ?? "");
                setConflict(null);
                onChanged();
              }}
            >
              Use latest
            </Button>
            <Button size="sm" variant="outline" onClick={forceSave}>
              Overwrite with mine
            </Button>
          </div>
        </div>
      )}
      <label className="block">
        <span className="mb-1 block font-mono text-xs uppercase text-muted-foreground">
          translation
        </span>
        <textarea
          rows={2}
          dir={isRtl(locale) ? "rtl" : "ltr"}
          value={value}
          readOnly={!canEdit}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (!canEdit || !(e.metaKey || e.ctrlKey)) return;
            // Ctrl/⌘ + Enter submits for review; Ctrl/⌘ + S keeps the draft.
            if (e.key === "Enter" && value.trim() !== "" && !save.isPending) {
              e.preventDefault();
              save.mutate(true);
            } else if (e.key.toLowerCase() === "s" && !save.isPending) {
              e.preventDefault();
              save.mutate(false);
            }
          }}
          placeholder="Enter translation…"
          aria-label={`Translation (${locale})`}
          className="w-full resize-none rounded border border-input bg-card px-2.5 py-2 text-sm outline-none focus:border-primary read-only:opacity-70"
        />
      </label>
      <LayoutPreview
        keyId={row.key_id}
        locale={locale}
        source={row.source_text}
        sourceLocale={sourceLocale}
        value={value}
        onChange={setValue}
        canEdit={canEdit}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Pill className={over ? "border-danger/40 text-danger" : ""}>
          {value.length}
          {row.max_length !== null ? `/${row.max_length}` : ""} chars
        </Pill>
        {canEdit && (
          <span className="hidden text-[11px] text-muted-foreground sm:inline">
            {MOD}+Enter submit · {MOD}+S save
          </span>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {canEdit && canAi && value.trim() === "" && (
            <Button
              variant="ghost"
              size="sm"
              disabled={ai.isPending}
              aria-label="Translate with AI"
              className="gap-1 rounded border border-ai/40 bg-ai/10 px-2.5 py-1 text-xs text-ai hover:bg-ai/20"
              onClick={() => ai.mutate()}
            >
              <Sparkles className="size-3" /> {ai.isPending ? "Translating…" : "Translate with AI"}
            </Button>
          )}
          {canEdit && (
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={save.isPending}
                title={`Save draft (${MOD}+S)`}
                className="rounded border border-border px-2.5 py-1 text-xs hover:bg-accent"
                onClick={() => save.mutate(false)}
              >
                Save draft
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={save.isPending || value.trim() === ""}
                title={`Submit for review (${MOD}+Enter)`}
                className="rounded border border-border px-2.5 py-1 text-xs hover:bg-accent"
                onClick={() => save.mutate(true)}
              >
                Submit for review
              </Button>
            </>
          )}
          {canApprove && status === "review" && cell && (
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={decide.isPending}
                className="rounded border border-danger/40 px-2.5 py-1 text-xs text-danger hover:bg-danger/10"
                onClick={() => setRejecting(true)}
              >
                Reject
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={decide.isPending}
                className="flex items-center gap-1 rounded bg-success px-2.5 py-1 text-xs font-medium text-primary-foreground"
                onClick={() => decide.mutate("approve")}
              >
                <Check className="size-3.5" /> Approve
              </Button>
            </>
          )}
        </div>
      </div>
      {rejecting && (
        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim()) decide.mutate("reject");
          }}
        >
          <textarea
            aria-label="Rejection reason"
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why is this being rejected?"
            className="w-full resize-none rounded border border-input bg-card px-2.5 py-2 text-sm"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              variant="destructive"
              disabled={!reason.trim() || decide.isPending}
            >
              Reject translation
            </Button>
          </div>
        </form>
      )}
      {(missing.length > 0 || over) && value !== "" && (
        <div className="rounded border border-danger/40 bg-danger/10 p-2.5 text-xs">
          <ul className="space-y-0.5 text-foreground/80">
            {missing.map((t) => (
              <li key={t}>
                • Missing placeholder <span className="token-chip">{t}</span>
              </li>
            ))}
            {over && (
              <li>
                • Exceeds max UI length ({value.length}/{row.max_length})
              </li>
            )}
          </ul>
        </div>
      )}
      <QaPanel
        cell={cell}
        fix={canEdit && canAi ? { keyId: row.key_id, locale, onApplied: onChanged } : undefined}
      />
      <Tabs defaultValue="tm" className="pt-3">
        <ScrollFade>
          <TabsList className="h-8 w-full justify-start overflow-x-auto bg-card [&>button]:shrink-0">
            <TabsTrigger value="tm" className="h-6 text-xs">
              Translation Memory
            </TabsTrigger>
            <TabsTrigger value="mt" className="h-6 text-xs">
              AI / Machine Translation
            </TabsTrigger>
            <TabsTrigger value="aireview" className="h-6 text-xs">
              AI review
            </TabsTrigger>
            <TabsTrigger value="source" className="h-6 text-xs">
              Source check
            </TabsTrigger>
            <TabsTrigger value="suggestions" className="h-6 text-xs">
              Suggestions
            </TabsTrigger>
            <TabsTrigger value="history" className="h-6 text-xs">
              History
            </TabsTrigger>
            <TabsTrigger value="comments" className="h-6 text-xs">
              Comments
            </TabsTrigger>
            <TabsTrigger value="issues" className="h-6 text-xs">
              Issues
            </TabsTrigger>
          </TabsList>
        </ScrollFade>
        <TabsContent value="tm" className="mt-3">
          <TmPanel
            keyId={row.key_id}
            projectId={projectId}
            sourceLocale={sourceLocale}
            locale={locale}
            sourceText={row.source_text}
            cell={cell}
            canEdit={canEdit}
            onApplied={onChanged}
          />
        </TabsContent>
        <TabsContent value="mt" className="mt-3">
          <AiPanel
            keyId={row.key_id}
            projectId={projectId}
            env={env}
            locale={locale}
            cell={cell}
            canRun={canAi}
            onDone={onChanged}
          />
        </TabsContent>
        <TabsContent value="aireview" className="mt-3">
          <ReviewPanel
            cell={cell}
            canRun={canAi}
            canEdit={canEdit}
            keyId={row.key_id}
            locale={locale}
            onChanged={onChanged}
          />
        </TabsContent>
        <TabsContent value="source" className="mt-3">
          <SourceCheckPanel
            keyId={row.key_id}
            projectId={projectId}
            context={row.context}
            canRun={canAi}
            canManage={hasPermission("keys.manage")}
            onChanged={onChanged}
          />
        </TabsContent>
        <TabsContent value="suggestions" className="mt-3">
          <SuggestionsPanel
            keyId={row.key_id}
            locale={locale}
            canSuggest={hasPermission("translations.suggest")}
            canEdit={canEdit}
            onAccepted={onChanged}
          />
        </TabsContent>
        <TabsContent value="history" className="mt-3">
          <HistoryPanel
            translationId={cell?.id}
            version={version}
            canEdit={canEdit}
            onRestored={onChanged}
          />
        </TabsContent>
        <TabsContent value="comments" className="mt-3">
          <CommentsPanel
            keyId={row.key_id}
            locale={locale}
            canComment={hasPermission("translations.edit") || hasPermission("translations.approve")}
          />
        </TabsContent>
        <TabsContent value="issues" className="mt-3">
          <IssuesPanel keyId={row.key_id} projectId={projectId} locale={locale} canEdit={canEdit} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
