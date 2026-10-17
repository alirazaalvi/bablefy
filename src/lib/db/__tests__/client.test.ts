import { describe, expect, it, vi } from "vitest";
import type { DbRequest, DbResult } from "@/server/db/types";
import { createDbClient } from "../client";

function setup(result: DbResult | ((r: DbRequest | { kind: "session" }) => DbResult)) {
  const calls: (DbRequest | { kind: "session" })[] = [];
  const client = createDbClient(async (req) => {
    calls.push(req);
    return typeof result === "function" ? result(req) : result;
  });
  return { client, calls };
}
const q = (c: unknown) => c as Extract<DbRequest, { kind: "query" }>;

describe("query builder", () => {
  it("serializes selects with filters, order and range", async () => {
    const { client, calls } = setup({ data: [{ id: 1 }], error: null });
    const res = await client
      .from("keys")
      .select("id, name")
      .eq("project_id", "p")
      .in("id", [1, 2])
      .not("tags", "is", null)
      .order("name", { ascending: false })
      .range(10, 19);
    expect(res).toEqual({ data: [{ id: 1 }], error: null });
    expect(q(calls[0])).toMatchObject({
      table: "keys",
      op: "select",
      select: "id,name",
      order: [{ col: "name", ascending: false }],
      offset: 10,
      limit: 10,
      filters: [
        { col: "project_id", op: "eq", val: "p" },
        { col: "id", op: "in", val: [1, 2] },
        { col: "tags", op: "is", val: null, not: true },
      ],
    });
  });

  it("returns a single row, null for maybeSingle and an error for the wrong row count", async () => {
    expect(
      (
        await setup({ data: [{ a: 1 }], error: null })
          .client.from("t")
          .select()
          .single()
      ).data,
    ).toEqual({ a: 1 });
    expect(
      (await setup({ data: [], error: null }).client.from("t").select().maybeSingle()).data,
    ).toBeNull();
    const none = await setup({ data: [], error: null }).client.from("t").select().single();
    expect(none.error?.code).toBe("PGRST116");
    const many = await setup({ data: [{}, {}], error: null })
      .client.from("t")
      .select()
      .maybeSingle();
    expect(many.error?.code).toBe("PGRST116");
  });

  it("only returns rows from writes when select() is chained", async () => {
    const { client, calls } = setup({ data: [{ id: "n" }], error: null });
    expect((await client.from("keys").insert({ name: "a" })).data).toBeNull();
    expect(q(calls[0]).returning).toBe(false);
    const withRows = await client.from("keys").insert({ name: "a" }).select("id").single();
    expect(withRows.data).toEqual({ id: "n" });
    expect(q(calls[1])).toMatchObject({ op: "insert", returning: true, select: "id" });
  });

  it("maps upsert options, update and delete", async () => {
    const { client, calls } = setup({ data: [], error: null });
    await client.from("t").upsert({ a: 1 }, { onConflict: "a", ignoreDuplicates: true });
    await client.from("t").update({ b: 2 }).match({ id: "1", org: "2" });
    await client.from("t").delete().eq("id", "1");
    expect(q(calls[0])).toMatchObject({ op: "upsert", onConflict: "a", ignoreDuplicates: true });
    expect(q(calls[1])).toMatchObject({
      op: "update",
      payload: { b: 2 },
      filters: [{ col: "id" }, { col: "org" }],
    });
    expect(q(calls[2])).toMatchObject({ op: "delete" });
  });

  it("passes database errors through and turns transport failures into errors", async () => {
    const e = { message: "denied", code: "42501" };
    expect((await setup({ data: null, error: e }).client.from("t").select()).error).toEqual(e);
    const client = createDbClient(async () => {
      throw new Error("offline");
    });
    expect((await client.from("t").select()).error).toMatchObject({
      message: "offline",
      code: "FETCH",
    });
  });
});

describe("rpc", () => {
  it("sends named arguments and returns the data", async () => {
    const { client, calls } = setup({ data: "uuid", error: null });
    expect(await client.rpc("create_project", { _org: "o" })).toEqual({
      data: "uuid",
      error: null,
    });
    expect(calls[0]).toEqual({ kind: "rpc", name: "create_project", args: { _org: "o" } });
  });
});

describe("disabled auth, storage and realtime", () => {
  const session = { data: { id: "u1", email: "a@b.c" }, error: null };
  it("reports the configured owner as the signed-in user", async () => {
    const { client, calls } = setup(session);
    expect((await client.auth.getUser()).data.user).toMatchObject({ id: "u1", email: "a@b.c" });
    expect((await client.auth.getSession()).data.session?.access_token).toBe("no-auth");
    expect(calls).toHaveLength(1); // the session is fetched once
    const cb = vi.fn();
    client.auth.onAuthStateChange(cb);
    await vi.waitFor(() =>
      expect(cb).toHaveBeenCalledWith(
        "INITIAL_SESSION",
        expect.objectContaining({ user: expect.anything() }),
      ),
    );
  });
  it("refuses sign-in flows and uploads with clear messages", async () => {
    const { client } = setup(session);
    expect((await client.auth.signInWithPassword()).error?.message).toMatch(/turned off/);
    expect((await client.storage.from("b").upload()).error?.message).toMatch(/not configured/);
    expect(client.channel().on().subscribe()).toBeTruthy();
  });
});
