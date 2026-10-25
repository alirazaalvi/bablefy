import { AiGlossaryDialog } from "@/lib/glossary/AiDialogs";
import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Pencil, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DataState } from "@/components/tms/DataState";
import { PageHeader, Pill } from "@/components/tms/status";
import { tenantKey, useTenant } from "@/lib/tenant";
import { errorMessage } from "@/lib/errors";
import {
  clearMemory,
  deleteTerm,
  downloadText,
  fetchAllTm,
  fetchGlossaryLocales,
  fetchTerms,
  fetchTmStats,
  importGlossary,
  importTm,
  readFileText,
  saveTerm,
  type ImportSummary,
  type Term,
  type TermInput,
} from "@/lib/glossary/api";
import {
  parseGlossaryCsv,
  parseTbx,
  parseTmx,
  serializeGlossaryCsv,
  serializeTbx,
  serializeTmx,
} from "@/lib/glossary/formats";
import { TermDialog } from "@/lib/glossary/TermDialog";

import { TmPanel } from "@/lib/glossary/TmPanel";

export const Route = createFileRoute("/_authenticated/glossaries")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Glossaries & Memory · Bablefy Enterprise" },
      { name: "description", content: "Termbase entries and translation memory statistics." },
      { property: "og:title", content: "Glossaries & Memory · Bablefy Enterprise" },
      {
        property: "og:description",
        content: "Termbase entries and translation memory statistics.",
      },
    ],
  }),
  component: Glossaries,
});

const describeImport = (what: string, r: ImportSummary) => {
  const parts = [
    `${r.created} created`,
    r.updated ? `${r.updated} updated` : "",
    r.skipped ? `${r.skipped} duplicates skipped` : "",
    r.rejected.length ? `${r.rejected.length} rejected` : "",
  ].filter(Boolean);
  return `${what}: ${parts.join(", ")}`;
};

function Glossaries() {
  const { current, hasPermission, can } = useTenant();
  const qc = useQueryClient();
  const orgId = current!.id;
  const canManage = hasPermission("glossary.manage");
  const canClear = can(["owner", "admin"]);
  const fileRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<Term | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Term | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [report, setReport] = useState<string[]>([]);

  const terms = useQuery({
    queryKey: tenantKey("glossary", orgId),
    queryFn: () => fetchTerms(orgId),
  });
  const locales = useQuery({
    queryKey: tenantKey("glossary-locales", orgId),
    queryFn: () => fetchGlossaryLocales(orgId),
  });
  const stats = useQuery({
    queryKey: tenantKey("tm-stats", orgId),
    queryFn: () => fetchTmStats(orgId),
  });
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: tenantKey("glossary", orgId) }),
      qc.invalidateQueries({ queryKey: tenantKey("tm-stats", orgId) }),
      qc.invalidateQueries({ queryKey: tenantKey("tm-segments", orgId) }),
    ]);

  const save = useMutation({
    mutationFn: (t: TermInput) => saveTerm(orgId, t),
    onSuccess: async () => {
      setDialogOpen(false);
      setSaveError(null);
      await refresh();
      toast.success("Term saved");
    },
    onError: (e) =>
      setSaveError(
        /duplicate|unique/i.test(errorMessage(e)) ? "That term already exists." : errorMessage(e),
      ),
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteTerm(id),
    onSuccess: async () => {
      setConfirmDelete(null);
      await refresh();
      toast.success("Term deleted");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const clear = useMutation({
    mutationFn: () => clearMemory(orgId),
    onSuccess: async (n) => {
      setConfirmClear(false);
      await refresh();
      toast.success(`Cleared ${n} segments`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const importFile = useMutation({
    mutationFn: async (file: File) => {
      const text = await readFileText(file);
      const ext = file.name.split(".").pop()?.toLowerCase();
      if (ext === "tmx") {
        const p = parseTmx(text);
        if (p.segments.length === 0 && p.errors.length) throw new Error(p.errors[0]!.reason);
        return {
          label: "Translation memory",
          r: await importTm(orgId, p.segments),
          parseErrors: p.errors,
        };
      }
      if (ext === "csv" || ext === "tbx") {
        const p = ext === "csv" ? parseGlossaryCsv(text) : parseTbx(text);
        if (p.rows.length === 0 && p.errors.length) throw new Error(p.errors[0]!.reason);
        return { label: "Glossary", r: await importGlossary(orgId, p.rows), parseErrors: p.errors };
      }
      throw new Error("Choose a .csv, .tbx or .tmx file.");
    },
    onSuccess: async ({ label, r, parseErrors }) => {
      await refresh();
      setReport([
        ...parseErrors.map((e) => `Row ${e.row}: ${e.reason}`),
        ...r.rejected.map((e) => `Row ${e.row}: ${e.reason}`),
      ]);
      toast.success(describeImport(label, r));
    },
    onError: (e) => {
      setReport([]);
      toast.error(errorMessage(e));
    },
  });

  const cols = locales.data ?? [];
  const list = terms.data ?? [];
  const exportTerms = list.map(({ term, pos, dnt, notes, translations }) => ({
    term,
    pos,
    dnt,
    notes,
    translations,
  }));
  const exportTm = async () =>
    downloadText(
      "translation-memory.tmx",
      serializeTmx(await fetchAllTm(orgId)),
      "application/xml",
    );
  const cards: [string, string][] = [
    ["TM segments", (stats.data?.segments ?? 0).toLocaleString()],
    ["TM locales", String(stats.data?.locales ?? 0)],
    ["Glossary terms", list.length.toLocaleString()],
    [
      "Last updated",
      stats.data?.last_updated ? new Date(stats.data.last_updated).toLocaleDateString() : "—",
    ],
  ];
  return (
    <div>
      <PageHeader
        title="Glossaries & Memory"
        subtitle={`${list.length} terms · ${(stats.data?.segments ?? 0).toLocaleString()} TM segments`}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() =>
                downloadText("glossary.csv", serializeGlossaryCsv(exportTerms, cols), "text/csv")
              }
            >
              <Download /> CSV
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                downloadText("glossary.tbx", serializeTbx(exportTerms, "en-US"), "application/xml")
              }
            >
              <Download /> TBX
            </Button>
            <Button variant="outline" onClick={exportTm}>
              <Download /> TMX
            </Button>
            {canManage && (
              <>
                <AiGlossaryDialog onDone={refresh} />
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,.tbx,.tmx"
                  aria-label="Import file"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) importFile.mutate(f);
                    e.target.value = "";
                  }}
                />
                <Button
                  variant="outline"
                  onClick={() => fileRef.current?.click()}
                  disabled={importFile.isPending}
                >
                  <Upload /> Import
                </Button>
                <Button
                  onClick={() => {
                    setEditing(null);
                    setSaveError(null);
                    setDialogOpen(true);
                  }}
                >
                  Add term
                </Button>
              </>
            )}
          </>
        }
      />
      <div className="grid gap-6 p-5 lg:p-8">
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {cards.map(([l, v]) => (
            <div key={l} className="panel p-5">
              <div className="text-xs uppercase  text-muted-foreground">{l}</div>
              <div className="mt-1 font-mono text-xl">{v}</div>
            </div>
          ))}
        </div>
        {canClear && (stats.data?.segments ?? 0) > 0 && (
          <div>
            <Button variant="outline" onClick={() => setConfirmClear(true)}>
              Clear memory…
            </Button>
          </div>
        )}
        {report.length > 0 && (
          <ul role="alert" className="panel space-y-1 p-4 text-sm text-danger">
            {report.slice(0, 20).map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
        <DataState
          isLoading={terms.isLoading}
          error={terms.error as Error | null}
          onRetry={() => terms.refetch()}
          isEmpty={list.length === 0}
          emptyTitle="No glossary terms yet"
          emptyDescription={
            canManage
              ? "Add a term or import a CSV/TBX file."
              : "Terms added by your team will appear here."
          }
        >
          <div className="panel overflow-x-auto">
            <table className="w-full min-w-[700px] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50 text-left text-xs uppercase  text-muted-foreground">
                  {[
                    "Term",
                    ...cols.map((c) => c.toUpperCase()),
                    "Rule",
                    ...(canManage ? [""] : []),
                  ].map((h, i) => (
                    <th key={`${h}${i}`} className="px-4 py-4 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.map((t) => (
                  <tr key={t.id} className="border-t border-border/60">
                    <td className="px-4 py-4 font-medium">
                      {t.term}
                      {t.pos && (
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          {t.pos}
                        </span>
                      )}
                    </td>
                    {cols.map((c) => (
                      <td key={c} className="px-4 py-4">
                        {t.dnt ? t.term : (t.translations[c] ?? "")}
                      </td>
                    ))}
                    <td className="px-4 py-4">
                      {t.dnt ? <Pill>Do not translate</Pill> : t.notes && <Pill>{t.notes}</Pill>}
                    </td>
                    {canManage && (
                      <td className="px-4 py-4 text-right">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Edit ${t.term}`}
                          onClick={() => {
                            setEditing(t);
                            setSaveError(null);
                            setDialogOpen(true);
                          }}
                        >
                          <Pencil />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${t.term}`}
                          onClick={() => setConfirmDelete(t)}
                        >
                          <Trash2 />
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataState>
      </div>
      <div className="px-5 pb-8 lg:px-8">
        <TmPanel />
      </div>
      <TermDialog
        open={dialogOpen}
        term={editing}
        locales={cols}
        busy={save.isPending}
        error={saveError}
        onOpenChange={setDialogOpen}
        onSave={(t) => save.mutate(t)}
      />
      <Dialog open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {confirmDelete?.term}?</DialogTitle>
            <DialogDescription>
              QA checks and AI translation will stop enforcing this term.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => confirmDelete && remove.mutate(confirmDelete.id)}
            >
              Delete term
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={confirmClear} onOpenChange={setConfirmClear}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Clear translation memory?</DialogTitle>
            <DialogDescription>
              This removes all {(stats.data?.segments ?? 0).toLocaleString()} segments for{" "}
              {current!.name}. Approved translations are not affected.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="destructive" disabled={clear.isPending} onClick={() => clear.mutate()}>
              Clear memory
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
