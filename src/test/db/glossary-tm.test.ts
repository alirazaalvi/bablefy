// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb, type Session } from "./harness";

// Covers GLS-1, GLS-3 (QA hook), TM-1, TM-2, TM-4 (openspec/changes/lokalize-platform-foundation/specs/glossary-memory).
describe.skipIf(!hasDb)("glossary and translation memory", () => {
  const db = useDb();

  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const u: Record<string, string> = { owner };
    for (const role of ["admin", "manager", "translator", "reviewer", "viewer"]) {
      u[role] = await db.user();
      await db.member(org, u[role], role);
    }
    const mgr = await db.as(u.manager);
    const [{ id: project }] = await mgr.q<{ id: string }>(
      "select public.create_project($1, 'App', '', 'json', 'en-US', '{es,de}') as id",
      [org],
    );
    const approve = async (name: string, source: string, locale: string, value: string) => {
      const [{ id: key }] = await mgr.q<{ id: string }>(
        "insert into public.keys(org_id, project_id, name, source_text) values ($1, $2, $3, $4) returning id",
        [org, project, name, source],
      );
      await (
        await db.as(u.translator)
      ).q("select public.save_translation($1, $2, $3, null, true)", [key, locale, value]);
      const [{ id }] = await db.admin.q<{ id: string }>(
        "select id from public.translations where key_id = $1 and locale = $2",
        [key, locale],
      );
      await (
        await db.as(u.reviewer)
      ).q("select public.review_translation($1, 'approve', null, null)", [id]);
      return { key, id };
    };
    return { owner, org, u, project, mgr, approve };
  }
  const term = (
    s: Session,
    org: string,
    t: string,
    pos = "noun",
    dnt = false,
    project: string | null = null,
  ) =>
    s.err(
      "insert into public.glossary_terms(org_id, project_id, term, part_of_speech, do_not_translate) values ($1, $2, $3, $4, $5)",
      [org, project, t, pos, dnt],
    );

  describe("GLS-1 terms", () => {
    it("lets glossary managers write terms with per-locale translations; members read", async () => {
      const t = await setup();
      expect(await term(t.mgr, t.org, "cart")).toBeNull();
      const [{ id }] = await t.mgr.q<{ id: string }>(
        "select id from public.glossary_terms where term = 'cart'",
      );
      expect(
        await t.mgr.err(
          "insert into public.glossary_term_translations(term_id, org_id, locale, translation) values ($1, $2, 'es', 'carrito'), ($1, $2, 'de', 'Warenkorb')",
          [id, t.org],
        ),
      ).toBeNull();
      const viewer = await db.as(t.u.viewer);
      expect(
        await viewer.q(
          "select locale, translation from public.glossary_term_translations where term_id = $1 order by locale",
          [id],
        ),
      ).toEqual([
        { locale: "de", translation: "Warenkorb" },
        { locale: "es", translation: "carrito" },
      ]);
      expect(await term(await db.as(t.u.translator), t.org, "wishlist")).toMatch(
        /row-level security/,
      );
      expect(await term(viewer, t.org, "x1")).toMatch(/row-level security/);
    });

    it("rejects duplicates case-insensitively, per scope", async () => {
      const t = await setup();
      expect(await term(t.mgr, t.org, "Cart")).toBeNull();
      expect(await term(t.mgr, t.org, "cart")).toMatch(/duplicate|unique/);
      expect(await term(t.mgr, t.org, "cart", "verb")).toBeNull();
      expect(await term(t.mgr, t.org, "cart", "noun", false, t.project)).toBeNull();
    });

    it("returns org-wide and project-scoped terms that occur in a source text", async () => {
      const t = await setup();
      await term(t.mgr, t.org, "cart");
      await term(t.mgr, t.org, "Lokalize", "noun", true, t.project);
      await term(t.mgr, t.org, "invoice");
      const [c] = await db.admin.q<{ id: string }>(
        "select id from public.glossary_terms where term = 'cart' and org_id = $1",
        [t.org],
      );
      await db.admin.q(
        "insert into public.glossary_term_translations(term_id, org_id, locale, translation) values ($1, $2, 'es', 'carrito')",
        [c.id, t.org],
      );
      const rows = await (
        await db.as(t.u.translator)
      ).q<{ term: string; translation: string | null; do_not_translate: boolean }>(
        "select * from public.glossary_terms_for($1, 'es', 'Add to cart in Lokalize')",
        [t.project],
      );
      expect(rows.map((r) => r.term).sort()).toEqual(["Lokalize", "cart"]);
      expect(rows.find((r) => r.term === "cart")?.translation).toBe("carrito");
      expect(rows.find((r) => r.term === "Lokalize")?.do_not_translate).toBe(true);
    });
  });

  describe("GLS-3 QA hook", () => {
    it("warns when the glossary translation or a do-not-translate term is missing from the target", async () => {
      const t = await setup();
      await term(t.mgr, t.org, "cart");
      await term(t.mgr, t.org, "Lokalize", "noun", true);
      const [c] = await db.admin.q<{ id: string }>(
        "select id from public.glossary_terms where term = 'cart' and org_id = $1",
        [t.org],
      );
      await db.admin.q(
        "insert into public.glossary_term_translations(term_id, org_id, locale, translation) values ($1, $2, 'es', 'carrito')",
        [c.id, t.org],
      );
      const [{ id: key }] = await t.mgr.q<{ id: string }>(
        "insert into public.keys(org_id, project_id, name, source_text) values ($1, $2, 'a.b', 'Your cart at Lokalize') returning id",
        [t.org, t.project],
      );
      const tr = await db.as(t.u.translator);
      await tr.q("select public.save_translation($1, 'es', 'Tu bolsa en Lokalizar', null, false)", [
        key,
      ]);
      const [{ id }] = await db.admin.q<{ id: string }>(
        "select id from public.translations where key_id = $1 and locale = 'es'",
        [key],
      );
      const f = await tr.q<{ rule: string; severity: string }>(
        "select rule, severity from public.qa_findings($1)",
        [id],
      );
      expect(f).toEqual([
        { rule: "glossary-term", severity: "warning" },
        { rule: "glossary-term", severity: "warning" },
      ]);
      await tr.q(
        "select public.save_translation($1, 'es', 'Tu carrito en Lokalize', null, false)",
        [key],
      );
      expect(await tr.q("select * from public.qa_findings($1)", [id])).toEqual([]);
    });
  });

  describe("TM-1 capture", () => {
    it("stores a segment on approval, updates it on re-approval, and ignores unapproved text", async () => {
      const t = await setup();
      const a = await t.approve("auth.signin", "Sign in", "es", "Iniciar sesión");
      let rows = await db.admin.q(
        "select source_text, target_text, source_locale, target_locale from public.translation_memory where org_id = $1",
        [t.org],
      );
      expect(rows).toEqual([
        {
          source_text: "Sign in",
          target_text: "Iniciar sesión",
          source_locale: "en-US",
          target_locale: "es",
        },
      ]);
      await (
        await db.as(t.u.translator)
      ).q("select public.save_translation($1, 'es', 'Entrar', null, true)", [a.key]);
      expect(
        await db.admin.q("select 1 from public.translation_memory where org_id = $1", [t.org]),
      ).toHaveLength(1);
      await (
        await db.as(t.u.reviewer)
      ).q("select public.review_translation($1, 'approve', null, null)", [a.id]);
      rows = await db.admin.q(
        "select target_text from public.translation_memory where org_id = $1",
        [t.org],
      );
      expect(rows).toEqual([{ target_text: "Entrar" }]);
    });
  });

  describe("TM-2 lookup", () => {
    it("scores exact matches 100, fuzzy matches between threshold and 100, drops lower ones, and respects tenancy", async () => {
      const t = await setup();
      await t.approve("auth.signin", "Sign in", "es", "Iniciar sesión");
      const s = await db.as(t.u.translator);
      const look = (text: string, threshold = 70) =>
        s.q<{ source_text: string; target_text: string; score: number }>(
          "select * from public.tm_lookup($1, 'en-US', 'es', $2, $3)",
          [t.org, text, threshold],
        );
      expect((await look("Sign in"))[0]).toMatchObject({
        target_text: "Iniciar sesión",
        score: 100,
      });
      const fuzzy = await look("Sign in now");
      expect(fuzzy).toHaveLength(1);
      expect(fuzzy[0].score).toBeGreaterThanOrEqual(70);
      expect(fuzzy[0].score).toBeLessThan(100);
      expect(await look("Completely different sentence")).toEqual([]);

      const stranger = await db.user();
      const other = await db.org(stranger, "Other Co");
      expect(
        await (
          await db.as(stranger)
        ).err("select * from public.tm_lookup($1, 'en-US', 'es', 'Sign in', 70)", [t.org]),
      ).toMatch(/member/i);
      expect(
        await (
          await db.as(stranger)
        ).q("select * from public.tm_lookup($1, 'en-US', 'es', 'Sign in', 70)", [other]),
      ).toEqual([]);
    });
  });

  describe("TM-4 stats and clear", () => {
    it("computes stats, lets admins clear, and rejects managers", async () => {
      const t = await setup();
      await t.approve("a.one", "One", "es", "Uno");
      await t.approve("a.two", "Two", "de", "Zwei");
      const s = await db.as(t.u.viewer);
      const [st] = await s.q<{ segments: string; locales: string; last_updated: string }>(
        "select * from public.tm_stats($1)",
        [t.org],
      );
      expect(Number(st.segments)).toBe(2);
      expect(Number(st.locales)).toBe(2);
      expect(st.last_updated).toBeTruthy();
      expect(await t.mgr.err("select public.clear_translation_memory($1)", [t.org])).toMatch(
        /owner or admin/i,
      );
      await (await db.as(t.u.admin)).q("select public.clear_translation_memory($1)", [t.org]);
      expect(
        await db.admin.q("select 1 from public.translation_memory where org_id = $1", [t.org]),
      ).toEqual([]);
    });
  });
});
