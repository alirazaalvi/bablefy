import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import { downloadText, readFileText } from "@/lib/glossary/api";
import { exportFileFn, importFileFn, importLokaliseFn } from "@/lib/content/files.functions";
import { preTranslate, replaceTranslations, type ReplaceResult } from "@/lib/content/api";
import { FORMAT_OPTIONS, type EnvironmentName, type FileFormat } from "@/lib/projects/api";

const field = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

interface Common {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  projectId: string;
  env: EnvironmentName;
  locales: string[];
  format: FileFormat;
}

export function ImportDialog({
  open,
  onOpenChange,
  projectId,
  env,
  locales,
  format,
  onImported,
}: Common & { onImported: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [locale, setLocale] = useState(locales[0] ?? "");
  const [strategy, setStrategy] = useState<"keep" | "overwrite">("keep");
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [from, setFrom] = useState<"file" | "lokalise">("file");
  const [approveReviewed, setApproveReviewed] = useState(false);
  const [report, setReport] = useState<{
    created: number;
    updated: number;
    skipped: number;
    invalid: { key: string; reason: string }[];
    /** Set for a Lokalise import. */
    approved?: number;
    unknownLanguages?: string[];
  } | null>(null);
  const run = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Choose a file to import.");
      const text = await readFileText(file);
      if (from === "lokalise") {
        const res = await importLokaliseFn({ data: { projectId, env, text, approveReviewed } });
        if (!res.ok) throw new Error(res.message);
        const r = res.report;
        return {
          created: r.keysCreated + r.translations,
          updated: 0,
          skipped: r.skipped + r.keysExisting,
          invalid: r.invalid,
          approved: r.approved,
          unknownLanguages: r.unknownLanguages,
        };
      }
      const res = await importFileFn({
        data: {
          projectId,
          env,
          locale: locale || locales[0]!,
          format,
          filename: file.name,
          text,
          strategy,
        },
      });
      if (!res.ok) throw new Error(res.message);
      return res.report;
    },
    onSuccess: (r) => {
      setReport(r);
      setProblem(null);
      onImported();
      toast.success(`Imported: ${r.created} created, ${r.updated} updated, ${r.skipped} skipped`);
    },
    onError: (e) => {
      setReport(null);
      setProblem(errorMessage(e));
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setReport(null);
          setProblem(null);
          setFile(null);
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Import file</DialogTitle>
          <DialogDescription>
            Adds keys from a source-language file or translations from a target-language file ({env}
            ). Files up to 10 MB; nothing is written if the file has errors.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="imp-from">Import from</Label>
            <select
              id="imp-from"
              className={field}
              value={from}
              onChange={(e) => setFrom(e.target.value as "file" | "lokalise")}
            >
              <option value="file">A translation file</option>
              <option value="lokalise">A Lokalise export (all languages at once)</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="imp-file">File</Label>
            <input
              ref={fileRef}
              id="imp-file"
              type="file"
              className="block w-full text-sm"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </div>
          {from === "lokalise" && (
            <div className="space-y-2 text-sm">
              <p className="text-xs text-muted-foreground">
                Download your keys from the Lokalise API with translations included (JSON). Keys,
                context, tags and every language come across; existing keys and translations are
                never overwritten. Plural keys are listed so you can add them as ICU plurals.
              </p>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={approveReviewed}
                  onChange={(e) => setApproveReviewed(e.target.checked)}
                />
                Keep translations Lokalise had reviewed as approved
              </label>
            </div>
          )}
          <div className={from === "lokalise" ? "hidden" : "grid grid-cols-2 gap-3"}>
            <div className="space-y-1.5">
              <Label htmlFor="imp-locale">Language</Label>
              <select
                id="imp-locale"
                className={field}
                value={locale || locales[0]}
                onChange={(e) => setLocale(e.target.value)}
              >
                {locales.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="imp-strategy">Existing entries</Label>
              <select
                id="imp-strategy"
                className={field}
                value={strategy}
                onChange={(e) => setStrategy(e.target.value as "keep" | "overwrite")}
              >
                <option value="keep">Keep existing</option>
                <option value="overwrite">Overwrite</option>
              </select>
            </div>
          </div>
          {problem && (
            <p role="alert" className="text-xs text-danger">
              {problem}
            </p>
          )}
          {report && (
            <div role="status" className="rounded border border-border bg-card p-3 text-sm">
              <p>
                {report.created} created · {report.updated} updated · {report.skipped} skipped ·{" "}
                {report.invalid.length} invalid
                {report.approved ? ` · ${report.approved} approved` : ""}
              </p>
              {report.unknownLanguages && report.unknownLanguages.length > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Not imported, the project has no {report.unknownLanguages.join(", ")}: add the
                  language and import again.
                </p>
              )}
              {report.invalid.length > 0 && (
                <ul className="mt-2 max-h-32 overflow-auto text-xs text-danger">
                  {report.invalid.slice(0, 50).map((i) => (
                    <li key={i.key}>
                      {i.key}: {i.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <DialogFooter>
            <Button type="submit" disabled={run.isPending}>
              Import
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ExportDialog({ open, onOpenChange, projectId, env, locales, format }: Common) {
  const [locale, setLocale] = useState(locales[0] ?? "");
  const [fmt, setFmt] = useState<FileFormat>(format);
  const [all, setAll] = useState(false);
  const [pseudo, setPseudo] = useState(false);
  const run = useMutation({
    mutationFn: async () => {
      const res = await exportFileFn({
        data: {
          projectId,
          env,
          locale: locale || locales[0]!,
          format: fmt,
          includeAll: all,
          pseudo,
        },
      });
      if (!res.ok) throw new Error(res.message);
      downloadText(res.file.filename, res.file.text, res.file.mime);
      return res.file;
    },
    onSuccess: (f) => {
      toast.success(`Exported ${f.count} entries to ${f.filename}`);
      onOpenChange(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Export</DialogTitle>
          <DialogDescription>
            Downloads one language from the {env} environment. By default only approved translations
            are included.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run.mutate();
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="exp-locale">Language</Label>
              <select
                id="exp-locale"
                className={field}
                value={locale || locales[0]}
                onChange={(e) => setLocale(e.target.value)}
              >
                {locales.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exp-format">Format</Label>
              <select
                id="exp-format"
                className={field}
                value={fmt}
                onChange={(e) => setFmt(e.target.value as FileFormat)}
              >
                {FORMAT_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
            Include translations that are not approved yet
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={pseudo} onChange={(e) => setPseudo(e.target.checked)} />
            Pseudo-localize the source text (to test layouts before real translations exist)
          </label>
          <DialogFooter>
            <Button type="submit" disabled={run.isPending}>
              Download
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Confirmation for bulk operations over the current filter (CNT-10); shows the item count before anything runs. */
export function BulkDialog({
  open,
  onOpenChange,
  title,
  count,
  noun,
  detail,
  action,
  busy,
  progress,
  onConfirm,
  note,
  onNoteChange,
}: {
  note?: string;
  onNoteChange?: (v: string) => void;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  count: number | null;
  noun: string;
  detail: string;
  action: string;
  busy: boolean;
  progress: { done: number; total: number } | null;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {count === null
              ? "Counting matching strings…"
              : count === 0
                ? `There are no ${noun} with the current filters.`
                : `${count.toLocaleString()} ${noun} match the current filters. ${detail}`}
          </DialogDescription>
        </DialogHeader>
        {onNoteChange && (
          <div className="space-y-1.5">
            <Label htmlFor="ai-note">Context for the AI (optional)</Label>
            <textarea
              id="ai-note"
              rows={3}
              maxLength={1000}
              disabled={busy}
              value={note ?? ""}
              onChange={(e) => onNoteChange(e.target.value)}
              placeholder="e.g. Checkout screen of a banking app. Formal tone, the customer is a small-business owner."
              className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
            <p className="text-xs text-muted-foreground">
              Applies to every language in this run, together with each string's own context.
            </p>
          </div>
        )}
        {progress && (
          <p role="status" className="text-sm text-muted-foreground">
            Processed {progress.done} of {progress.total}…
          </p>
        )}
        <DialogFooter>
          <Button disabled={busy || !count} onClick={onConfirm}>
            {action}
            {count ? ` ${count.toLocaleString()}` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Fills untranslated strings from translation memory (Crowdin "pre-translate"): drafts only, nothing is approved. */
export function PreTranslateDialog({
  open,
  onOpenChange,
  projectId,
  env,
  locales,
  onDone,
}: Omit<Common, "format"> & { onDone: () => void }) {
  const [locale, setLocale] = useState("");
  const [threshold, setThreshold] = useState("100");
  const run = useMutation({
    mutationFn: () =>
      preTranslate(projectId, env, {
        locales: locale ? [locale] : null,
        threshold: Number(threshold),
      }),
    onSuccess: (r) => {
      toast.success(
        r.filled === 0
          ? "No translation memory matches found for the untranslated strings"
          : `Filled ${r.filled} strings from translation memory as drafts`,
      );
      onDone();
      onOpenChange(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Pre-translate from translation memory</DialogTitle>
          <DialogDescription>
            Fills untranslated strings with the best match from your translation memory. Results are
            drafts with placeholders checked; existing translations are never changed.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run.mutate();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pt-locale">Language</Label>
              <select
                id="pt-locale"
                className={field}
                value={locale}
                onChange={(e) => setLocale(e.target.value)}
              >
                <option value="">All target languages</option>
                {locales.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pt-threshold">Minimum match</Label>
              <select
                id="pt-threshold"
                className={field}
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
              >
                <option value="100">100% (exact matches only)</option>
                <option value="90">90% and above</option>
                <option value="80">80% and above</option>
                <option value="70">70% and above</option>
              </select>
            </div>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={run.isPending}>
              Pre-translate
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Find and replace in one language's translations: preview the changes, then apply them as drafts. */
export function ReplaceDialog({
  open,
  onOpenChange,
  projectId,
  env,
  locales,
  onDone,
}: Omit<Common, "format"> & { onDone: () => void }) {
  const [locale, setLocale] = useState("");
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [includeApproved, setIncludeApproved] = useState(false);
  const [preview, setPreview] = useState<ReplaceResult | null>(null);
  const input = {
    locale: locale || locales[0] || "",
    find,
    replace,
    matchCase,
    wholeWord,
    includeApproved,
  };
  const reset = () => setPreview(null);
  const run = useMutation({
    mutationFn: (dryRun: boolean) => replaceTranslations(projectId, env, input, dryRun),
    onSuccess: (r) => {
      if (r.dry_run) setPreview(r);
      else {
        toast.success(`Replaced in ${r.changed} translations. They are drafts again.`);
        onDone();
        onOpenChange(false);
        setPreview(null);
      }
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setPreview(null);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Find and replace</DialogTitle>
          <DialogDescription>
            Changes translations in one language. Matching is literal (no patterns). Edited strings
            become drafts; changes that would alter a string's placeholders are skipped.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run.mutate(true);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="fr-locale">Language</Label>
            <select
              id="fr-locale"
              className={field}
              value={input.locale}
              onChange={(e) => {
                setLocale(e.target.value);
                reset();
              }}
            >
              {locales.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fr-find">Find</Label>
              <input
                id="fr-find"
                className={field}
                value={find}
                maxLength={200}
                onChange={(e) => {
                  setFind(e.target.value);
                  reset();
                }}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fr-replace">Replace with</Label>
              <input
                id="fr-replace"
                className={field}
                value={replace}
                maxLength={2000}
                onChange={(e) => {
                  setReplace(e.target.value);
                  reset();
                }}
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={matchCase}
                onChange={(e) => {
                  setMatchCase(e.target.checked);
                  reset();
                }}
              />{" "}
              Match case
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={wholeWord}
                onChange={(e) => {
                  setWholeWord(e.target.checked);
                  reset();
                }}
              />{" "}
              Whole word
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={includeApproved}
                onChange={(e) => {
                  setIncludeApproved(e.target.checked);
                  reset();
                }}
              />{" "}
              Include approved (they go back to review)
            </label>
          </div>
          {preview && (
            <div role="status" className="rounded-md border border-border bg-muted/40 p-3 text-sm">
              <p>
                {preview.matched} matching, <strong>{preview.changed} will change</strong>
                {preview.skipped_approved ? `, ${preview.skipped_approved} approved skipped` : ""}
                {preview.skipped_placeholders
                  ? `, ${preview.skipped_placeholders} skipped to protect placeholders`
                  : ""}
                .
              </p>
              <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                {preview.samples.map((s) => (
                  <li key={s.key}>
                    <code>{s.key}</code>: {s.before} →{" "}
                    <span className="text-foreground">{s.after}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <DialogFooter>
            <Button type="submit" variant="outline" disabled={run.isPending || !find}>
              Preview
            </Button>
            <Button
              type="button"
              disabled={run.isPending || !preview || preview.changed === 0}
              onClick={() => run.mutate(false)}
            >
              {preview ? `Replace in ${preview.changed}` : "Replace"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
