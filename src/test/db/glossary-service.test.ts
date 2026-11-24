// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("glossary lookup as the server uses it", () => {
  const db = useDb();
  it("works for the service role, with and without matching terms", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const svc = await db.service();
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es']) as id",
      [org],
    );
    expect(
      await svc.err("select * from public.glossary_terms_for($1,'es','Hello Workspace')", [
        project,
      ]),
    ).toBeNull();
    const [{ id: term }] = await o.q<{ id: string }>(
      "insert into public.glossary_terms(org_id, term) values ($1,'Workspace') returning id",
      [org],
    );
    await o.q(
      "insert into public.glossary_term_translations(term_id, org_id, locale, translation) values ($1,$2,'es','Espacio')",
      [term, org],
    );
    const rows = await svc.q<{ term: string; translation: string }>(
      "select term, translation from public.glossary_terms_for($1,'es','Open the Workspace')",
      [project],
    );
    expect(rows).toEqual([{ term: "Workspace", translation: "Espacio" }]);
  });
});
