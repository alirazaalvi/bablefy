import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));

import {
  FORMAT_OPTIONS,
  addLocale,
  archiveProject,
  createProject,
  deleteProject,
  fetchProjects,
  parseLocaleList,
  promoteEnvironment,
  removeLocale,
  restoreProject,
  updateProject,
} from "@/lib/projects/api";

// Covers PRJ-1..PRJ-6 client API.
describe("projects api", () => {
  beforeEach(() => supabaseMock.reset());

  it("lists the supported file formats", () => {
    expect(FORMAT_OPTIONS.map((f) => f.value)).toEqual([
      "json",
      "yaml",
      "xliff",
      "po",
      "android_xml",
      "ios_strings",
      "properties",
      "arb",
      "csv",
      "resx",
    ]);
  });

  describe("parseLocaleList", () => {
    it("splits on commas and spaces, dedupes and reports invalid codes", () => {
      expect(parseLocaleList("es, de  fr,es")).toEqual({
        locales: ["es", "de", "fr"],
        invalid: [],
      });
      expect(parseLocaleList("es, not_a_locale, pt-BR")).toEqual({
        locales: ["es", "pt-BR"],
        invalid: ["not_a_locale"],
      });
      expect(parseLocaleList("  ")).toEqual({ locales: [], invalid: [] });
    });
  });

  describe("fetchProjects (PRJ-2)", () => {
    it("merges derived stats and defaults missing stats to zero", async () => {
      supabaseMock.onTable("projects", () => [
        {
          id: "p1",
          name: "App",
          repo: "o/a",
          format: "json",
          source_locale: "en-US",
          archived_at: null,
        },
        {
          id: "p2",
          name: "Web",
          repo: "",
          format: "po",
          source_locale: "en-US",
          archived_at: null,
        },
      ]);
      supabaseMock.onRpc("project_stats", () => [
        { project_id: "p1", key_count: "12", locale_count: "3", progress: 40 },
      ]);
      const rows = await fetchProjects("org1");
      expect(rows[0]).toMatchObject({ id: "p1", key_count: 12, locale_count: 3, progress: 40 });
      expect(rows[1]).toMatchObject({ id: "p2", key_count: 0, locale_count: 0, progress: 0 });
      expect(supabaseMock.calls[0]?.filters).toContainEqual(["eq", "org_id", "org1"]);
      expect(supabaseMock.calls[0]?.filters).toContainEqual(["is", "archived_at", null]);
    });

    it("throws backend errors", async () => {
      supabaseMock.onTable("projects", () => ({ data: null, error: { message: "boom" } }));
      await expect(fetchProjects("org1")).rejects.toMatchObject({ message: "boom" });
    });
  });

  describe("createProject (PRJ-1)", () => {
    it("calls create_project with trimmed values and returns the id", async () => {
      supabaseMock.onRpc("create_project", () => "new-id");
      const id = await createProject("org1", {
        name: " Mobile ",
        repo: " o/a ",
        format: "xliff",
        sourceLocale: "en-US",
        targetLocales: ["es", "de"],
      });
      expect(id).toBe("new-id");
      expect(supabaseMock.rpcCalls[0]).toEqual({
        name: "create_project",
        args: {
          _org: "org1",
          _name: "Mobile",
          _repo: "o/a",
          _format: "xliff",
          _source: "en-US",
          _targets: ["es", "de"],
        },
      });
    });

    it("validates before calling the backend", async () => {
      await expect(
        createProject("o", {
          name: "x",
          repo: "",
          format: "json",
          sourceLocale: "en-US",
          targetLocales: ["es"],
        }),
      ).rejects.toThrow(/2 and 80/);
      await expect(
        createProject("o", {
          name: "Valid",
          repo: "",
          format: "json",
          sourceLocale: "en-US",
          targetLocales: [],
        }),
      ).rejects.toThrow(/target locale/);
      await expect(
        createProject("o", {
          name: "Valid",
          repo: "",
          format: "json",
          sourceLocale: "es",
          targetLocales: ["es"],
        }),
      ).rejects.toThrow(/source/);
      expect(supabaseMock.rpcCalls).toEqual([]);
    });

    it("turns duplicate-name errors into a friendly message", async () => {
      supabaseMock.onRpc("create_project", () => ({
        data: null,
        error: { message: "A project with this name already exists" },
      }));
      await expect(
        createProject("o", {
          name: "Valid",
          repo: "",
          format: "json",
          sourceLocale: "en-US",
          targetLocales: ["es"],
        }),
      ).rejects.toThrow("A project with this name already exists");
    });
  });

  describe("lifecycle (PRJ-3..PRJ-6)", () => {
    it("updates name, repo and description", async () => {
      supabaseMock.onTable("projects", () => ({ data: null, error: null }));
      await updateProject("p1", { name: " Renamed ", repo: "o/b", description: "d" });
      const c = supabaseMock.calls.find((x) => x.op === "update")!;
      expect(c.payload).toEqual({ name: "Renamed", repo: "o/b", description: "d" });
      expect(c.filters).toContainEqual(["eq", "id", "p1"]);
    });

    it("archives, restores, deletes with confirmation, and manages locales via RPCs", async () => {
      await archiveProject("p1");
      await restoreProject("p1");
      await deleteProject("p1", "App");
      await addLocale("p1", "it");
      await removeLocale("p1", "fr");
      await promoteEnvironment("p1", "staging", "production");
      expect(supabaseMock.rpcCalls.map((c) => [c.name, c.args])).toEqual([
        ["archive_project", { _id: "p1" }],
        ["restore_project", { _id: "p1" }],
        ["delete_project", { _id: "p1", _confirm: "App" }],
        ["add_project_locale", { _project: "p1", _locale: "it" }],
        ["remove_project_locale", { _project: "p1", _locale: "fr" }],
        ["promote_environment", { _project: "p1", _from: "staging", _to: "production" }],
      ]);
    });

    it("rejects an invalid locale code before calling the backend", async () => {
      await expect(addLocale("p1", "not a locale")).rejects.toThrow(/locale/i);
      expect(supabaseMock.rpcCalls).toEqual([]);
    });

    it("returns the promotion summary", async () => {
      supabaseMock.onRpc("promote_environment", () => ({ created: 2, updated: 1, unchanged: 3 }));
      expect(await promoteEnvironment("p1", "staging", "production")).toEqual({
        created: 2,
        updated: 1,
        unchanged: 3,
      });
    });
  });
});
