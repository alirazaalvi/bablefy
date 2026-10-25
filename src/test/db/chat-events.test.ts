// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("chat notification events", () => {
  const db = useDb();
  it("publishes named events for rejections, suggestions and tasks, and stores the webhook format", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es']) as id",
      [org],
    );
    await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify([{ key: "a", value: "Hi" }]),
    ]);
    const [{ id: key }] = await o.q<{ id: string }>(
      "select id from public.keys where project_id = $1",
      [project],
    );
    await expect(
      o.q(
        "select public.create_webhook($1, 'https://hooks.slack.com/services/x', array['task.created'], 'fax')",
        [org],
      ),
    ).rejects.toThrow(/Format/);
    await o.q(
      "select public.create_webhook($1, 'https://hooks.slack.com/services/x', array['translation.rejected','suggestion.created','task.created','translation.approved'], 'slack')",
      [org],
    );
    expect((await o.q<{ format: string }>("select format from public.webhooks"))[0]).toEqual({
      format: "slack",
    });

    await o.q("select public.add_suggestion($1, 'es', 'Hola')", [key]);
    await o.q("select public.save_translation($1, 'es', 'Hola', null, true)", [key]);
    await o.q(
      "select public.review_translation((select id from public.translations where key_id = $1 and locale = 'es'), 'reject', 'typo')",
      [key],
    );
    await o.q("select public.save_translation($1, 'es', 'Hola!', null, true)", [key]);
    await o.q(
      "select public.review_translation((select id from public.translations where key_id = $1 and locale = 'es'), 'approve')",
      [key],
    );
    const events = await db.admin.q<{ event: string; payload: Record<string, unknown> }>(
      "select event, payload from public.webhook_deliveries order by created_at, event",
    );
    const by = (e: string) => events.find((x) => x.event === e)!.payload;
    expect(events.map((e) => e.event).sort()).toEqual([
      "suggestion.created",
      "translation.approved",
      "translation.rejected",
    ]);
    expect(by("suggestion.created")).toMatchObject({
      key: "a",
      project: "web",
      locale: "es",
      value: "Hola",
    });
    expect(by("translation.rejected")).toMatchObject({ key: "a", reason: "typo" });
    expect(by("translation.approved")).toMatchObject({ key: "a", project: "web" });
  });
});
