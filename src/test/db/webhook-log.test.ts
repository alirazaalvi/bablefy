// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

interface Log {
  total: number;
  rows: {
    id: string;
    host: string;
    event: string;
    status: string;
    attempts: number;
    last_error: string | null;
  }[];
}

describe.skipIf(!hasDb)("webhook delivery log", () => {
  const db = useDb();
  it("lists deliveries for managers with only the host, filters, and redelivers a copy", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const translator = await db.user();
    await db.member(org, translator, "translator");
    const o = await db.as(owner);
    const [{ r }] = await o.q<{ r: { id: string } }>(
      "select public.create_webhook($1, 'https://hooks.slack.com/services/T0/B0/secret', array['task.created'], 'slack') as r",
      [org],
    );
    const hook = r.id;
    const put = (status: string, error: string | null) =>
      db.admin.q(
        "insert into public.webhook_deliveries(org_id, webhook_id, event, payload, status, attempts, last_error) values ($1,$2,'task.created','{\"title\":\"x\"}',$3,$4,$5)",
        [org, hook, status, status === "failed" ? 5 : 1, error],
      );
    await put("delivered", null);
    await put("failed", "HTTP 500");
    await put("pending", null);
    const list = async (status: string | null = null) =>
      (
        await o.q<{ l: Log }>("select public.list_webhook_deliveries($1, null, $2) as l", [
          org,
          status,
        ])
      )[0]!.l;
    const all = await list();
    expect(all.total).toBe(3);
    expect(all.rows[0]!.host).toBe("https://hooks.slack.com");
    expect(JSON.stringify(all)).not.toContain("secret");
    const failed = await list("failed");
    expect(failed).toMatchObject({ total: 1, rows: [{ last_error: "HTTP 500", attempts: 5 }] });
    await expect(
      o.q("select public.list_webhook_deliveries($1, null, 'nope')", [org]),
    ).rejects.toThrow(/Unknown status/);

    const t = await db.as(translator);
    await expect(t.q("select public.list_webhook_deliveries($1)", [org])).rejects.toThrow(
      /permission/i,
    );
    await expect(t.q("select public.redeliver_webhook($1)", [failed.rows[0]!.id])).rejects.toThrow(
      /permission/i,
    );

    await o.q("select public.redeliver_webhook($1)", [failed.rows[0]!.id]);
    expect((await list()).total).toBe(4);
    expect((await list("pending")).total).toBe(2);
    const pending = (await list("pending")).rows[0]!.id;
    await expect(o.q("select public.redeliver_webhook($1)", [pending])).rejects.toThrow(
      /still waiting/,
    );
    await o.q("update public.webhooks set enabled = false where id = $1", [hook]);
    await expect(o.q("select public.redeliver_webhook($1)", [failed.rows[0]!.id])).rejects.toThrow(
      /disabled/,
    );
  });
});
