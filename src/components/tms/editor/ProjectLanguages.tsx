import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { LanguageNameField } from "@/components/tms/LanguageNameField";
import { LocaleInput } from "@/components/tms/LocaleInput";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { localeName } from "@/lib/locales";
import { addLocale, fetchLocales } from "@/lib/projects/api";
import { tenantKey, useTenant } from "@/lib/tenant";

/**
 * The languages a new key will get, with a way to add any other. Languages belong to the project, so one added here
 * applies to all of its keys.
 */
export function ProjectLanguages({ projectId }: { projectId: string }) {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const locales = useQuery({
    queryKey: tenantKey("project-locales", orgId, projectId),
    queryFn: () => fetchLocales(projectId),
  });
  const list = [...(locales.data ?? [])].sort((a, b) => Number(b.is_source) - Number(a.is_source));
  const add = useMutation({
    mutationFn: (locale: string) => addLocale(projectId, locale, name),
    onSuccess: async (_, locale) => {
      toast.success(`${name.trim() || localeName(locale)} added to the project`);
      setCode("");
      setName("");
      // Every key gains the language, so anything showing keys or progress is out of date.
      await Promise.all(
        ["project-locales", "keys", "projects"].map((name) =>
          qc.invalidateQueries({ queryKey: [name, orgId] }),
        ),
      );
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const submit = () => {
    if (code.trim() && !add.isPending) add.mutate(code.trim());
  };

  return (
    <div className="space-y-1.5" role="group" aria-label="Languages">
      <p className="text-sm font-medium">Languages</p>
      <ul className="flex flex-wrap gap-1.5">
        {list.map((l) => (
          <li key={l.locale} className="rounded-md bg-secondary px-2 py-1 text-xs">
            {l.name || localeName(l.locale)}{" "}
            <span className="text-muted-foreground">{l.locale}</span>
            {l.is_source && <span className="text-muted-foreground"> · source</span>}
          </li>
        ))}
      </ul>
      {hasPermission("projects.configure") && (
        <>
          <div
            className="flex gap-2"
            // Enter in this box adds the language; it must not create the key.
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.defaultPrevented) {
                e.preventDefault();
                submit();
              }
            }}
          >
            <LocaleInput
              aria-label="Add a language"
              placeholder="Search any language"
              value={code}
              exclude={list.map((l) => l.locale)}
              onChange={setCode}
              className="flex-1"
            />
            <Button
              type="button"
              variant="outline"
              disabled={!code.trim() || add.isPending}
              onClick={submit}
            >
              Add language
            </Button>
          </div>
          <div
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              }
            }}
          >
            <LanguageNameField code={code} value={name} onChange={setName} />
          </div>
          <p className="text-xs text-muted-foreground">
            A language you add applies to every key in this project. Not listed? Type its code (such
            as qaa) and give it a name.
          </p>
        </>
      )}
    </div>
  );
}
