// @vitest-environment node
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { createDbClient } from "@/lib/db/client";
import { pgConn } from "@/server/db/pg-dev";
import { createDatabase, createPgRunner } from "@/server/db/runner";
import { handleRest, type RestDeps } from "@/server/rest/core";
import { routes } from "@/server/rest/routes";
import { hasDb, useDb } from "./harness";

// AI translation and review from the API, so CI and agents can do what the web app does.
describe.skipIf(!hasDb)("AI over the REST API", () => {
  const db = useDb();
  let pool: pg.Pool;
  afterAll(async () => pool?.end());
  const admin = () => {
    if (!pool) {
      pool = new pg.Pool({ connectionString: db.url, max: 4 });
      pool.on("error", () => {});
    }
    const database = createDatabase(createPgRunner(async () => pgConn(await pool.connect())));
    return createDbClient((req) => database.execute({ role: "service_role" }, req)) as never;
  };

  async function setup(scopes = ["write"]) {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1,'web','','json','en-US',array['es','de']) as id",
      [org],
    );
    await o.q("select public.import_entries($1,'production','en-US',$2::jsonb,'keep')", [
      project,
      JSON.stringify([
        { key: "greet", value: "Hello {name}" },
        { key: "bye", value: "Goodbye" },
      ]),
    ]);
    let reply = JSON.stringify({
      accuracy: 90,
      fluency: 90,
      terminology: 90,
      tone: 90,
      issues: [],
      summary: "Reads well and keeps the meaning of the original.",
    });
    const deps: RestDeps = {
      admin: admin(),
      verifyUser: async () => null,
      authenticateKey: async () => ({ orgId: org, keyId: "k", scopes }),
      ai: async () => ({
        admin: admin(),
        decrypt: async (c) => c,
        platformKey: "k",
        translator: { translate: async (a) => `${a.targetLocale}:${a.text}` },
        makeLlm: () => ({ complete: async () => reply }),
      }),
    };
    const call = async (path: string, body: unknown) => {
      const res = await handleRest(
        new Request(`http://x/api/public/v1/${path}`, {
          method: "POST",
          headers: { authorization: "Bearer lk_x", "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        `/${path}`,
        routes,
        deps,
      );
      return { status: res.status, body: await res.json() };
    };
    const statuses = async () =>
      db.admin.q<{ locale: string; status: string; value: string }>(
        "select t.locale, t.status::text, t.value from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and t.locale <> 'en-US' order by t.locale, k.name",
        [project],
      );
    const setReply = (next: string) => (reply = next);
    return { o, org, project, call, statuses, reply: setReply };
  }

  it("translates what is untranslated, as AI output that still needs review", async () => {
    const s = await setup();
    const r = await s.call(`projects/${s.project}/ai/translate`, { locales: ["es"] });
    expect(r.body).toMatchObject({ translated: 2, remaining: 0, errors: [] });
    expect(await s.statuses()).toEqual(
      [
        { locale: "de", status: "untranslated", value: "" },
        { locale: "de", status: "untranslated", value: "" },
        { locale: "es", status: "ai", value: "es:Goodbye" },
        { locale: "es", status: "draft", value: "es:Hello {name}" },
      ].map((x) => (x.value === "es:Hello {name}" ? { ...x, status: "ai" } : x)),
    );
  });

  it("re-translates outdated AI text on request, never what a person approved", async () => {
    const s = await setup();
    await s.call(`projects/${s.project}/ai/translate`, { locales: ["es"] });
    const ids = await s.o.q<{ id: string }>(
      "select t.id from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and t.locale = 'es' and k.name = 'greet'",
      [s.project],
    );
    await s.o.q(
      "select public.save_translation(key_id, 'es', value, null, true) from public.translations where id = $1",
      [ids[0]!.id],
    );
    await s.o.q("select public.review_translation($1,'approve')", [ids[0]!.id]);
    await s.o.q(
      "update public.keys set source_text = source_text || ' now' where project_id = $1",
      [s.project],
    );
    expect(
      (await s.call(`projects/${s.project}/ai/translate`, { locales: ["es"] })).body.translated,
    ).toBe(0);
    const r = await s.call(`projects/${s.project}/ai/translate`, {
      locales: ["es"],
      include_outdated: true,
    });
    expect(r.body.translated).toBe(1);
    const es = (await s.statuses()).filter((x) => x.locale === "es").map((x) => x.value);
    expect(es).toEqual(["es:Goodbye now", "es:Hello {name}"]); // the approved one is left alone
  });

  it("scores AI translations without ever approving them, and marks the text as generated", async () => {
    const s = await setup();
    await s.o.q(
      "insert into public.project_ai_settings(project_id, org_id, auto_approve_min) values ($1,$2,70)",
      [s.project, s.org],
    );
    await s.call(`projects/${s.project}/ai/translate`, { locales: ["es"] });
    const r = await s.call(`projects/${s.project}/ai/review`, {});
    expect(r.body).toMatchObject({ ai_generated: true, remaining: 0 });
    expect(r.body.reviewed).toHaveLength(2);
    expect((await s.statuses()).some((x) => x.status === "approved")).toBe(false);
    expect((await s.call(`projects/${s.project}/ai/review`, {})).body.reviewed).toEqual([]);
  });

  it("redoes outdated text only when a machine wrote it and nobody has touched it since", async () => {
    const s = await setup();
    await s.call(`projects/${s.project}/ai/translate`, { locales: ["es"] });
    const [{ key_id }] = await s.o.q<{ key_id: string }>(
      "select t.key_id from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and t.locale = 'es' and k.name = 'bye'",
      [s.project],
    );
    await s.o.q("select public.save_translation($1,'es','Adios',null,true)", [key_id]);
    await s.o.q(
      "update public.keys set source_text = source_text || ' now' where project_id = $1",
      [s.project],
    );
    const r = await s.call(`projects/${s.project}/ai/translate`, {
      locales: ["es"],
      include_outdated: true,
    });
    expect(r.body).toMatchObject({ translated: 1, remaining: 0 });
    const es = (await s.statuses()).filter((x) => x.locale === "es").map((x) => x.value);
    expect(es).toEqual(["Adios", "es:Hello {name} now"]);
  });

  it("reports a model that answers badly as the provider's failure, without internals", async () => {
    const s = await setup();
    await s.call(`projects/${s.project}/ai/translate`, { locales: ["es"] });
    s.reply("not json");
    const r = await s.call(`projects/${s.project}/ai/review`, {});
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/did not give a usable answer/);
  });

  it("needs a key that may write", async () => {
    const s = await setup(["read"]);
    expect((await s.call(`projects/${s.project}/ai/translate`, {})).status).toBe(403);
  });
});
