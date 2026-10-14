import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";

export interface MatchedTerm {
  term: string;
  translation: string | null;
  do_not_translate: boolean;
}

type Rpc = (
  name: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: unknown }>;

/** Glossary terms occurring in `sourceText` that apply to `locale` in `projectId` (GLS-3). Pass a server client to use it from the backend. */
export async function getTermsFor(
  projectId: string,
  locale: string,
  sourceText: string,
  client: { rpc: Rpc } = supabase as unknown as { rpc: Rpc },
): Promise<MatchedTerm[]> {
  const { data, error } = await client.rpc("glossary_terms_for", {
    _project: projectId,
    _locale: locale,
    _source: sourceText,
  });
  if (error) throw new Error(errorMessage(error));
  return (data ?? []) as MatchedTerm[];
}

/** Prompt fragment instructing a model to honour the glossary; empty when no term matches. */
export function glossaryPromptBlock(terms: MatchedTerm[]): string {
  if (terms.length === 0) return "";
  const lines = terms.map((t) =>
    t.do_not_translate
      ? `- Keep "${t.term}" exactly as written (do not translate).`
      : `- Translate "${t.term}" as "${t.translation}".`,
  );
  return `Glossary (mandatory):\n${lines.join("\n")}`;
}
