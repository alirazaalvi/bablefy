import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { validateTerm, type Term, type TermInput } from "@/lib/glossary/api";

const BLANK: TermInput = { term: "", pos: "", dnt: false, notes: "", translations: {} };

/** Create or edit one glossary term and its per-locale translations (GLS-1). */
export function TermDialog({
  open,
  term,
  locales,
  busy,
  error,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  term: Term | null;
  locales: string[];
  busy: boolean;
  error: string | null;
  onOpenChange: (o: boolean) => void;
  onSave: (t: TermInput) => void;
}) {
  const [form, setForm] = useState<TermInput>(BLANK);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setForm(
        term
          ? {
              id: term.id,
              projectId: term.project_id,
              term: term.term,
              pos: term.pos,
              dnt: term.dnt,
              notes: term.notes,
              translations: { ...term.translations },
            }
          : BLANK,
      );
      setProblem(null);
    }
  }, [open, term]);
  const shown = problem ?? error;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{term ? "Edit term" : "Add term"}</DialogTitle>
          <DialogDescription>
            Terms are matched in source text and enforced in QA checks and AI translation.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const p = validateTerm(form);
            setProblem(p);
            if (!p) onSave(form);
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="gt-term">Term</Label>
              <Input
                id="gt-term"
                value={form.term}
                onChange={(e) => setForm({ ...form, term: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gt-pos">Part of speech</Label>
              <Input
                id="gt-pos"
                placeholder="noun"
                value={form.pos}
                onChange={(e) => setForm({ ...form, pos: e.target.value })}
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.dnt}
              onChange={(e) => setForm({ ...form, dnt: e.target.checked })}
            />
            Do not translate
          </label>
          {!form.dnt && locales.length > 0 && (
            <div className="grid grid-cols-2 gap-3">
              {locales.map((l) => (
                <div key={l} className="space-y-1.5">
                  <Label htmlFor={`gt-${l}`}>{l.toUpperCase()}</Label>
                  <Input
                    id={`gt-${l}`}
                    value={form.translations[l] ?? ""}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        translations: { ...form.translations, [l]: e.target.value },
                      })
                    }
                  />
                </div>
              ))}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="gt-notes">Notes</Label>
            <Input
              id="gt-notes"
              placeholder="Never 'basket'"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
          {shown && (
            <p role="alert" className="text-xs text-danger">
              {shown}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              Save term
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
