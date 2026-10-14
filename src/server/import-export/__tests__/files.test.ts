// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  MAX_IMPORT_BYTES,
  FileError,
  checkFileType,
  exportProject,
  importFile,
  type UserClient,
} from "@/server/import-export/files";
import { getAdapter } from "@/server/formats";

// Covers CNT-11 (import: errors, type and size limits, report) and CNT-12 (export: approved only, round trip, formats).
const ok = <T>(data: T) => Promise.resolve({ data, error: null });
const project = {
  id: "p1",
  org_id: "org1",
  name: "mobile-app",
  format: "json",
  source_locale: "en-US",
};

function client(
  over: {
    rpc?: UserClient["rpc"];
    translations?: unknown[];
    keys?: unknown[];
    project?: Record<string, unknown> | null;
    allowed?: boolean;
  } = {},
): UserClient {
  const chain = (rows: unknown[]) => {
    const c: Record<string, unknown> = {};
    for (const m of ["eq", "order"]) c[m] = () => c;
    c["range"] = (a: number, b: number) => ok(rows.slice(a, b + 1));
    c["maybeSingle"] = () => ok(over.project === undefined ? project : over.project);
    return c;
  };
  return {
    rpc:
      over.rpc ??
      ((name: string) =>
        name === "has_permission"
          ? ok(over.allowed ?? true)
          : ok({ created: 1, updated: 0, skipped: 0, invalid: [] })),
    from: (table: string) => ({
      select: () =>
        chain(
          table === "projects"
            ? []
            : table === "keys"
              ? (over.keys ?? [])
              : (over.translations ?? []),
        ),
    }),
  } as unknown as UserClient;
}

describe("importFile", () => {
  const base = {
    projectId: "p1",
    env: "production",
    locale: "es",
    format: "json" as const,
    filename: "es.json",
    strategy: "keep" as const,
  };

  it("parses the file and imports atomically through the RPC, returning the report", async () => {
    const rpc = vi.fn(async () => ({
      data: { created: 2, updated: 0, skipped: 0, invalid: [] },
      error: null,
    }));
    const r = await importFile(client({ rpc }), { ...base, text: '{"a":"Uno","b":{"c":"Dos"}}' });
    expect(r.created).toBe(2);
    expect(rpc).toHaveBeenCalledWith("import_entries", {
      _project: "p1",
      _env: "production",
      _locale: "es",
      _entries: [
        { key: "a", value: "Uno" },
        { key: "b.c", value: "Dos" },
      ],
      _strategy: "keep",
    });
  });

  it("rejects malformed files with the line and writes nothing", async () => {
    const rpc = vi.fn();
    await expect(
      importFile(client({ rpc: rpc as never }), {
        ...base,
        filename: "es.po",
        format: "po",
        text: 'msgid "a"\nmsgid_plural "as"\n',
      }),
    ).rejects.toThrow(/Line 2: Plural forms are not supported\. Nothing was imported/);
    await expect(
      importFile(client({ rpc: rpc as never }), { ...base, text: '{"a": ' }),
    ).rejects.toThrow(/Nothing was imported/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects mismatching extensions and files over 10 MB", async () => {
    expect(() => checkFileType("strings.txt", "ios_strings")).toThrow(FileError);
    expect(() => checkFileType("a.YML", "yaml")).not.toThrow();
    await expect(importFile(client(), { ...base, filename: "es.xlf", text: "{}" })).rejects.toThrow(
      /does not look like a JSON file/,
    );
    await expect(
      importFile(client(), { ...base, text: "x".repeat(MAX_IMPORT_BYTES + 1) }),
    ).rejects.toThrow(/10 MB/);
  });

  it("surfaces backend refusals such as missing permission or archived projects", async () => {
    const rpc = async () => ({ data: null, error: { message: "Missing permission files.import" } });
    await expect(
      importFile(client({ rpc: rpc as never }), { ...base, text: '{"a":"b"}' }),
    ).rejects.toThrow("Missing permission files.import");
  });
});

describe("exportProject", () => {
  const translations = [
    {
      value: "Hola",
      status: "approved",
      keys: { name: "a.hi", source_text: "Hello", environment: "production" },
    },
    {
      value: "Borrador",
      status: "draft",
      keys: { name: "a.draft", source_text: "Draft", environment: "production" },
    },
    {
      value: "",
      status: "untranslated",
      keys: { name: "a.empty", source_text: "Empty", environment: "production" },
    },
  ];
  const input = { projectId: "p1", env: "production", locale: "es" };

  it("exports approved translations only by default, named after the project and locale", async () => {
    const out = await exportProject(client({ translations }), "u1", input);
    expect(out.filename).toBe("mobile-app.es.json");
    expect(out.count).toBe(1);
    expect(JSON.parse(out.text)).toEqual({ "a.hi": "Hola" });
  });

  it("includes drafts but never empty values when asked for all", async () => {
    const out = await exportProject(client({ translations }), "u1", { ...input, includeAll: true });
    expect(JSON.parse(out.text)).toEqual({ "a.draft": "Borrador", "a.hi": "Hola" });
  });

  it("supports XLIFF with source text, and re-importing an export reproduces the entries", async () => {
    const out = await exportProject(client({ translations }), "u1", { ...input, format: "xliff" });
    expect(out.filename).toBe("mobile-app.es.xlf");
    expect(out.text).toContain("<source>Hello</source>");
    expect(getAdapter("xliff").parse(out.text).entries).toEqual([{ key: "a.hi", value: "Hola" }]);
  });

  it("exports the source locale from the keys", async () => {
    const out = await exportProject(
      client({
        keys: [
          { name: "a.hi", source_text: "Hello" },
          { name: "b", source_text: "B" },
        ],
      }),
      "u1",
      { ...input, locale: "en-US" },
    );
    expect(JSON.parse(out.text)).toEqual({ "a.hi": "Hello", b: "B" });
  });

  it("pages through large projects", async () => {
    const many = Array.from({ length: 2500 }, (_, i) => ({
      value: `v${i}`,
      status: "approved",
      keys: { name: `k.${i}`, source_text: "s", environment: "production" },
    }));
    expect((await exportProject(client({ translations: many }), "u1", input)).count).toBe(2500);
  });

  it("refuses unknown projects and users without files.export", async () => {
    await expect(exportProject(client({ project: null }), "u1", input)).rejects.toThrow(
      /not found/,
    );
    await expect(exportProject(client({ allowed: false }), "u1", input)).rejects.toThrow(
      /permission/,
    );
  });
});
