import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));

import * as api from "@/lib/content/api";

const key: api.KeyInput = {
  name: "checkout.cart.title",
  source: "Your cart",
  maxLength: 30,
  tags: ["checkout"],
  plural: false,
  context: "",
};

// Covers CNT-1..CNT-10 client API.
describe("content api", () => {
  beforeEach(() => supabaseMock.reset());

  describe("keys (CNT-1)", () => {
    it("validates key input", () => {
      expect(api.validateKey({ ...key, name: " " })).toMatch(/required/);
      expect(api.validateKey({ ...key, name: "has space" })).toMatch(/no spaces/);
      expect(api.validateKey({ ...key, name: "a".repeat(256) })).toMatch(/255/);
      expect(api.validateKey({ ...key, source: "  " })).toMatch(/Source text/);
      expect(api.validateKey({ ...key, maxLength: 0 })).toMatch(/positive/);
      expect(api.validateKey({ ...key, maxLength: null })).toBeNull();
      expect(api.validateKey(key)).toBeNull();
    });

    it("creates a key in the selected environment", async () => {
      supabaseMock.onTable("keys", () => [{ id: "k1" }]);
      expect(await api.createKey("org1", "p1", "staging", key)).toBe("k1");
      expect(supabaseMock.calls[0]?.payload).toEqual({
        org_id: "org1",
        project_id: "p1",
        environment: "staging",
        name: "checkout.cart.title",
        source_text: "Your cart",
        max_length: 30,
        plural: false,
        context: "",
        tags: ["checkout"],
      });
    });

    it("refuses invalid keys without calling the backend and surfaces duplicates", async () => {
      await expect(
        api.createKey("o", "p", "production", { ...key, name: "bad name" }),
      ).rejects.toThrow(/no spaces/);
      expect(supabaseMock.calls).toEqual([]);
      supabaseMock.onTable("keys", () => ({
        data: null,
        error: {
          message:
            'duplicate key value violates unique constraint "keys_project_id_environment_name_key"',
        },
      }));
      await expect(api.createKey("o", "p", "production", key)).rejects.toThrow(/duplicate/);
    });

    it("updates and deletes keys", async () => {
      await api.updateKey("k1", key);
      await api.deleteKey("k1");
      expect(supabaseMock.calls.map((c) => c.op)).toEqual(["update", "delete"]);
      expect(supabaseMock.calls[1]?.filters).toContainEqual(["eq", "id", "k1"]);
    });
  });

  describe("listing (CNT-9)", () => {
    it("passes filters and the keyset cursor to list_keys", async () => {
      supabaseMock.onRpc("list_keys", () => [
        { key_id: "k1", name: "a", source_text: "A", translations: {} },
      ]);
      await api.listKeys({
        projectId: "p1",
        env: "production",
        status: "review",
        locale: "de",
        tag: "mobile",
        q: " cart ",
        after: { name: "a.z", id: "k9" },
        limit: 25,
      });
      expect(supabaseMock.rpcCalls[0]?.args).toEqual({
        _project: "p1",
        _env: "production",
        _status: "review",
        _locale: "de",
        _tag: "mobile",
        _q: "cart",
        _after_name: "a.z",
        _after_id: "k9",
        _limit: 25,
      });
    });

    it("sends nulls for absent filters and loads counts and tags", async () => {
      supabaseMock.onRpc("status_counts", () => [
        { status: "review", n: "3" },
        { status: "approved", n: 10 },
      ]);
      supabaseMock.onRpc("key_tags", () => [{ tag: "checkout" }, { tag: "mobile" }]);
      await api.listKeys({ projectId: "p1", env: "dev" });
      expect(supabaseMock.rpcCalls[0]?.args).toMatchObject({
        _status: null,
        _locale: null,
        _tag: null,
        _q: null,
        _limit: 50,
      });
      expect(await api.statusCounts("p1", "dev", ["es"])).toEqual({ review: 3, approved: 10 });
      expect(await api.keyTags("p1", "dev")).toEqual(["checkout", "mobile"]);
    });
  });

  describe("translations (CNT-2..CNT-5)", () => {
    it("saves, submits and reviews through RPCs", async () => {
      await api.saveTranslation("k1", "es", "Hola", 2, true);
      await api.reviewTranslation("t1", "reject", "Wrong tone", 3);
      expect(supabaseMock.rpcCalls).toEqual([
        {
          name: "save_translation",
          args: { _key: "k1", _locale: "es", _value: "Hola", _expected: 2, _submit: true },
        },
        {
          name: "review_translation",
          args: { _id: "t1", _decision: "reject", _reason: "Wrong tone", _expected: 3 },
        },
      ]);
    });

    it("turns version conflicts into a typed error carrying the latest value", async () => {
      supabaseMock.onRpc("save_translation", () => ({
        data: null,
        error: {
          message: "Version conflict",
          code: "40001",
          details: JSON.stringify({ value: "uno", status: "draft", version: 4 }),
        },
      }));
      const err = await api.saveTranslation("k1", "es", "dos", 3).catch((e) => e);
      expect(err).toBeInstanceOf(api.VersionConflict);
      expect((err as api.VersionConflict).latest).toEqual({
        value: "uno",
        status: "draft",
        version: 4,
      });
    });

    it("surfaces permission and QA errors as plain messages", async () => {
      supabaseMock.onRpc("review_translation", () => ({
        data: null,
        error: { message: "Blocking QA findings: placeholder-missing" },
      }));
      await expect(api.reviewTranslation("t1", "approve", null, null)).rejects.toThrow(
        "Blocking QA findings: placeholder-missing",
      );
    });

    it("maps statuses to lifecycle progress", () => {
      expect(api.STATUS_PROGRESS.untranslated).toBe(0);
      expect(api.STATUS_PROGRESS.approved).toBe(100);
      expect(api.STATUS_PROGRESS.review).toBeGreaterThan(api.STATUS_PROGRESS.ai);
    });
  });

  describe("history, QA and comments (CNT-6..CNT-8)", () => {
    it("loads revisions newest first, QA findings, and restores a revision", async () => {
      supabaseMock.onTable("translation_history", () => [{ id: "h2" }, { id: "h1" }]);
      supabaseMock.onRpc("qa_findings", () => [
        { rule: "too-long", severity: "error", message: "Length 31 exceeds maximum 30" },
      ]);
      expect(await api.fetchHistory("t1")).toHaveLength(2);
      expect(supabaseMock.calls[0]?.order).toEqual([{ column: "seq", ascending: false }]);
      expect((await api.fetchQa("t1"))[0]?.rule).toBe("too-long");
      await api.restoreRevision("h1", 5);
      expect(supabaseMock.rpcCalls.at(-1)).toEqual({
        name: "restore_revision",
        args: { _history: "h1", _expected: 5 },
      });
    });

    it("extracts mentions of members by first name or email prefix, ignoring strangers", () => {
      const members = [
        { user_id: "u1", display_name: "Maria Santos", email: "maria@x.com" },
        { user_id: "u2", display_name: null, email: "kenji.t@x.com" },
      ];
      expect(
        api.extractMentions("@maria please check, cc @kenji.t and @nobody", members).sort(),
      ).toEqual(["u1", "u2"]);
      expect(api.extractMentions("no mentions", members)).toEqual([]);
    });

    it("adds, edits and deletes comments and rejects empty bodies", async () => {
      await api.addComment("org1", "k1", "es", " hi @maria ", ["u1"]);
      expect(supabaseMock.calls[0]?.payload).toEqual({
        org_id: "org1",
        key_id: "k1",
        locale: "es",
        body: "hi @maria",
        mentions: ["u1"],
        parent_id: null,
      });
      await api.editComment("c1", "edited");
      await api.deleteComment("c1");
      await expect(api.addComment("o", "k", "es", "  ", [])).rejects.toThrow(/Write a comment/);
      await expect(api.editComment("c1", " ")).rejects.toThrow(/cannot be empty/);
    });
  });

  describe("bulk actions (CNT-10)", () => {
    it("returns per-item results and summarizes failures", async () => {
      supabaseMock.onRpc("bulk_review_translations", () => [
        { id: "a", ok: true, error: null },
        { id: "b", ok: false, error: "Blocking QA findings: placeholder-missing" },
      ]);
      const r = await api.bulkReview(["a", "b"], "approve");
      expect(api.summarizeBulk(r)).toEqual({
        ok: 1,
        failed: [{ id: "b", ok: false, error: "Blocking QA findings: placeholder-missing" }],
      });
    });

    it("caps selections at 1000 before calling the backend", async () => {
      const ids = Array.from({ length: 1001 }, (_, i) => String(i));
      await expect(api.bulkSubmit(ids)).rejects.toThrow(/at most 1000/);
      await expect(api.bulkReview(ids, "approve")).rejects.toThrow(/narrow the filter/);
      expect(supabaseMock.rpcCalls).toEqual([]);
    });
  });
});
