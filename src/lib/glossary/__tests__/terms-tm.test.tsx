import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));

import { getTermsFor, glossaryPromptBlock } from "@/lib/glossary/terms";
import { applyTmMatch, lookupTm, useTmMatches } from "@/lib/glossary/tm";

// Covers GLS-3 (term lookup for QA and AI prompts) and TM-2 (lookup + apply as draft, tenant-bounded).
describe("glossary terms helper", () => {
  beforeEach(() => supabaseMock.reset());

  it("asks the database for terms occurring in the source text", async () => {
    supabaseMock.onRpc("glossary_terms_for", () => [
      { term: "cart", translation: "carrito", do_not_translate: false },
    ]);
    expect(await getTermsFor("p1", "es", "Add to cart")).toEqual([
      { term: "cart", translation: "carrito", do_not_translate: false },
    ]);
    expect(supabaseMock.rpcCalls[0]).toEqual({
      name: "glossary_terms_for",
      args: { _project: "p1", _locale: "es", _source: "Add to cart" },
    });
  });

  it("accepts a server client so the backend can inject terms into prompts", async () => {
    const rpc = vi.fn(async () => ({
      data: [{ term: "Acme Pay", translation: null, do_not_translate: true }],
      error: null,
    }));
    const terms = await getTermsFor("p1", "es", "Use Acme Pay", { rpc });
    expect(rpc).toHaveBeenCalled();
    expect(glossaryPromptBlock(terms)).toBe(
      'Glossary (mandatory):\n- Keep "Acme Pay" exactly as written (do not translate).',
    );
  });

  it("builds an empty prompt when nothing matches and quotes translations otherwise", () => {
    expect(glossaryPromptBlock([])).toBe("");
    expect(
      glossaryPromptBlock([{ term: "cart", translation: "carrito", do_not_translate: false }]),
    ).toContain('Translate "cart" as "carrito".');
  });

  it("surfaces backend errors", async () => {
    supabaseMock.onRpc("glossary_terms_for", () => ({ data: null, error: { message: "denied" } }));
    await expect(getTermsFor("p1", "es", "x")).rejects.toThrow("denied");
  });
});

describe("translation memory lookup", () => {
  beforeEach(() => supabaseMock.reset());

  it("returns scored matches and skips blank text without a request", async () => {
    supabaseMock.onRpc("tm_lookup", () => [
      {
        id: "m1",
        source_text: "Sign in",
        target_text: "Iniciar sesión",
        score: "100",
        project_id: null,
      },
    ]);
    expect(await lookupTm("org1", "en-US", "es", "  ")).toEqual([]);
    expect(supabaseMock.rpcCalls).toEqual([]);
    const m = await lookupTm("org1", "en-US", "es", "Sign in");
    expect(m[0]).toMatchObject({ target_text: "Iniciar sesión", score: 100 });
    expect(supabaseMock.rpcCalls[0]?.args).toMatchObject({
      _org: "org1",
      _threshold: 70,
      _limit: 5,
    });
  });

  it("applies a match as a draft through save_translation (never approved)", async () => {
    supabaseMock.onRpc("save_translation", () => ({ id: "t1", status: "draft" }));
    await applyTmMatch("k1", "es", { target_text: "Iniciar sesión" }, 3);
    expect(supabaseMock.rpcCalls[0]).toEqual({
      name: "save_translation",
      args: { _key: "k1", _locale: "es", _value: "Iniciar sesión", _expected: 3, _submit: false },
    });
  });

  it("exposes matches to the editor through a tenant-keyed query", async () => {
    supabaseMock.onRpc("tm_lookup", () => [
      {
        id: "m1",
        source_text: "Sign in",
        target_text: "Iniciar sesión",
        score: 100,
        project_id: null,
      },
    ]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(
      () =>
        useTmMatches({ orgId: "org1", sourceLocale: "en-US", targetLocale: "es", text: "Sign in" }),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={qc}>{children}</QueryClientProvider>
        ),
      },
    );
    await waitFor(() => expect(result.current.data?.[0]?.target_text).toBe("Iniciar sesión"));
    expect(qc.getQueryCache().findAll({ queryKey: ["tm-matches", "org1"] })).toHaveLength(1);
  });

  it("does not query when the text is empty", () => {
    const qc = new QueryClient();
    renderHook(
      () => useTmMatches({ orgId: "org1", sourceLocale: "en-US", targetLocale: "es", text: "" }),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={qc}>{children}</QueryClientProvider>
        ),
      },
    );
    expect(supabaseMock.rpcCalls).toEqual([]);
  });
});
