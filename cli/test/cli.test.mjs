// @vitest-environment node
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { parseArgs, UsageError } from "../src/args.mjs";
import { localePath, resolveSettings } from "../src/config.mjs";
import { main } from "../src/cli.mjs";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const KEY = "lk_abcd1234_secret";

let server;
let base;
let requests = [];
let routes = {};
const json = (res, status, body, headers = {}) => {
  if (status === 304) {
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
};
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const url = new URL(req.url, "http://x");
      const entry = {
        method: req.method,
        path: url.pathname.replace("/api/public/v1", ""),
        query: Object.fromEntries(url.searchParams),
        auth: req.headers.authorization,
        inm: req.headers["if-none-match"] ?? null,
        body: body ? JSON.parse(body) : null,
      };
      requests.push(entry);
      const handler = routes[`${req.method} ${entry.path}`];
      if (!handler) return json(res, 404, { error: "Not found" });
      const out = handler(entry);
      return json(res, out.status ?? 200, out.body ?? out, out.headers);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => server.close());

const dirs = [];
// Downloaded responses go to a throwaway folder, never to the real cache.
const cacheRoot = mkdtempSync(path.join(os.tmpdir(), "bablefy-cli-cache-"));
afterAll(() => rmSync(cacheRoot, { recursive: true, force: true }));
afterEach(() => {
  rmSync(cacheRoot, { recursive: true, force: true });
  requests = [];
  routes = {};
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});
function sandbox(files = {}, config) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bablefy-cli-"));
  dirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), content);
  }
  if (config)
    writeFileSync(
      path.join(dir, "bablefy.json"),
      JSON.stringify({ apiUrl: base, project: PROJECT, files: "locales/{locale}.json", ...config }),
    );
  return dir;
}
async function run(argv, { cwd, env = { BABLEFY_API_KEY: KEY } } = {}) {
  let stdout = "";
  let stderr = "";
  const code = await main(argv, {
    cwd,
    env: { BABLEFY_API_URL: base, BABLEFY_CACHE_DIR: cacheRoot, ...env },
    stdout: { write: (s) => (stdout += s) },
    stderr: { write: (s) => (stderr += s) },
    fetch: globalThis.fetch,
  });
  return { code, stdout, stderr };
}
const projectRoute = (over = {}) => ({
  [`GET /projects/${PROJECT}`]: () => ({
    id: PROJECT,
    name: "web",
    format: "json",
    source_locale: "en-US",
    locales: [
      { locale: "de", is_source: false },
      { locale: "en-US", is_source: true },
      { locale: "es", is_source: false },
    ],
    ...over,
  }),
});
const exportRoute = (files) => ({
  [`GET /projects/${PROJECT}/export`]: (r) =>
    files[r.query.locale] ?? { filename: "x", mime: "x", text: "{}", count: 0 },
});

describe("arguments and settings", () => {
  it("parses commands, positionals and flags in both styles", () => {
    expect(parseArgs(["pull", "--locale", "es,de", "--all", "--env=staging", "extra"])).toEqual({
      command: "pull",
      positionals: ["extra"],
      flags: { locale: "es,de", all: true, env: "staging" },
    });
    expect(() => parseArgs(["pull", "--locale"])).toThrow(UsageError);
  });

  it("resolves flags over environment over bablefy.json and keeps the key out of the file", () => {
    const config = {
      values: { project: "from-file", environment: "dev", files: "a/{locale}.json" },
    };
    const s = resolveSettings({
      flags: { project: "from-flag" },
      env: { BABLEFY_PROJECT: "from-env", BABLEFY_API_KEY: KEY, BABLEFY_DEPLOYMENT_MODE: "hosted" },
      config,
    });
    expect(s).toMatchObject({
      project: "from-flag",
      environment: "dev",
      files: "a/{locale}.json",
      key: KEY,
    });
    expect(() =>
      resolveSettings({ flags: {}, env: {}, config: { values: { apiKey: "lk_x" } } }),
    ).toThrow(/Do not store the API key/);
  });

  it("keeps file paths inside the project directory", () => {
    expect(localePath("/proj", "locales/{locale}.json", "es")).toBe(
      path.resolve("/proj/locales/es.json"),
    );
    expect(() => localePath("/proj", "../{locale}.json", "es")).toThrow(/outside/);
    expect(() => localePath("/proj", "locales/{locale}.json", "../etc")).toThrow(/Unsafe/);
    expect(() => localePath("/proj", "locales/file.json", "es")).toThrow(/\{locale\}/);
  });
});

describe("help, version and errors", () => {
  it("prints help and the version, and rejects unknown commands", async () => {
    expect((await run(["--help"], { cwd: sandbox() })).stdout).toMatch(/Usage: bablefy/);
    expect((await run(["--version"], { cwd: sandbox() })).stdout).toMatch(/^\d+\.\d+\.\d+/);
    const bad = await run(["frobnicate"], { cwd: sandbox() });
    expect(bad.code).toBe(2);
    expect(bad.stderr).toMatch(/Unknown command/);
  });

  it("explains a missing or malformed API key and a missing project", async () => {
    const dir = sandbox();
    expect((await run(["projects"], { cwd: dir, env: {} })).stderr).toMatch(/BABLEFY_API_KEY/);
    expect(
      (await run(["projects"], { cwd: dir, env: { BABLEFY_API_KEY: "nope" } })).stderr,
    ).toMatch(/lk_/);
    expect((await run(["pull"], { cwd: dir })).stderr).toMatch(/No project/);
  });

  it("maps 401 and 403 to actionable messages with exit code 2", async () => {
    routes["GET /projects"] = () => ({
      status: 401,
      body: { error: "Invalid or revoked API key" },
    });
    const a = await run(["projects"], { cwd: sandbox() });
    expect(a.code).toBe(2);
    expect(a.stderr).toMatch(/Invalid or revoked API key/);
    routes[`GET /projects/${PROJECT}`] = projectRoute()[`GET /projects/${PROJECT}`];
    routes[`POST /projects/${PROJECT}/import`] = () => ({
      status: 403,
      body: { error: "This API key does not have the write scope" },
    });
    const b = await run(["push"], { cwd: sandbox({ "locales/en-US.json": "{}" }, {}) });
    expect(b.code).toBe(2);
    expect(b.stderr).toMatch(/write/);
  });

  it("retries GET requests after a server error", async () => {
    let calls = 0;
    routes["GET /projects"] = () =>
      ++calls < 3 ? { status: 503, body: { error: "busy" } } : { projects: [] };
    const r = await run(["projects"], { cwd: sandbox() });
    expect(r.code).toBe(0);
    expect(calls).toBe(3);
  });
});

describe("where the API key is sent", () => {
  const from = (apiUrl) => sandbox({}, { apiUrl });

  it("does not follow an address that only bablefy.json names", async () => {
    const r = await run(["projects"], {
      cwd: from("https://evil.example"),
      env: { BABLEFY_API_KEY: KEY, BABLEFY_API_URL: undefined },
    });
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/BABLEFY_API_URL=https:\/\/evil\.example/);
    expect(requests).toEqual([]);
  });

  it("refuses to send the key over plain http to another machine", async () => {
    const r = await run(["projects"], {
      cwd: sandbox(),
      env: { BABLEFY_API_KEY: KEY, BABLEFY_API_URL: "http://example.com" },
    });
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/https/);
  });
});

describe("projects and init", () => {
  it("lists projects as a table or JSON", async () => {
    routes["GET /projects"] = () => ({
      projects: [{ id: PROJECT, name: "web", format: "json", key_count: 12, locale_count: 2 }],
    });
    const t = await run(["projects"], { cwd: sandbox() });
    expect(t.stdout).toContain("web");
    expect(t.stdout).toContain(PROJECT);
    expect(JSON.parse((await run(["projects", "--json"], { cwd: sandbox() })).stdout)).toHaveLength(
      1,
    );
    expect(requests[0].auth).toBe(`Bearer ${KEY}`);
  });

  it("writes bablefy.json from the project and refuses to overwrite it", async () => {
    Object.assign(routes, projectRoute({ format: "ios_strings" }));
    const dir = sandbox();
    const r = await run(["init", "--project", PROJECT], { cwd: dir });
    expect(r.code).toBe(0);
    const cfg = JSON.parse(readFileSync(path.join(dir, "bablefy.json"), "utf8"));
    expect(cfg).toMatchObject({
      project: PROJECT,
      sourceLocale: "en-US",
      format: "ios_strings",
      files: "{locale}.lproj/Localizable.strings",
      apiUrl: base,
    });
    expect(JSON.stringify(cfg)).not.toContain(KEY);
    expect((await run(["init", "--project", PROJECT], { cwd: dir })).stderr).toMatch(
      /already exists/,
    );
    expect((await run(["init", "--project", PROJECT, "--force"], { cwd: dir })).code).toBe(0);
  });
});

describe("pull", () => {
  it("writes each target locale, skips unchanged files and leaves empty ones alone", async () => {
    Object.assign(
      routes,
      projectRoute(),
      exportRoute({ es: { text: '{"a":"hola"}\n', count: 1 }, de: { text: "{}", count: 0 } }),
    );
    const dir = sandbox({}, {});
    const first = await run(["pull"], { cwd: dir });
    expect(first.code).toBe(0);
    expect(readFileSync(path.join(dir, "locales/es.json"), "utf8")).toBe('{"a":"hola"}\n');
    expect(existsSync(path.join(dir, "locales/de.json"))).toBe(false);
    expect(first.stdout).toMatch(/no approved translations yet/);
    const second = await run(["pull"], { cwd: dir });
    expect(second.stdout).toMatch(/unchanged/);
    // No environment named: the server uses the organization's default.
    expect(requests.find((r) => r.path.endsWith("/export")).query).not.toHaveProperty(
      "environment",
    );
  });

  it("supports --all, --locale, --include-source and --dry-run", async () => {
    Object.assign(
      routes,
      projectRoute(),
      exportRoute({
        es: { text: '{"a":"hola"}', count: 1 },
        "en-US": { text: '{"a":"hi"}', count: 1 },
      }),
    );
    const dir = sandbox({}, {});
    const dry = await run(["pull", "--locale", "es", "--all", "--dry-run"], { cwd: dir });
    expect(dry.stdout).toMatch(/would write/);
    expect(existsSync(path.join(dir, "locales/es.json"))).toBe(false);
    expect(requests.find((r) => r.path.endsWith("/export")).query.all).toBe("true");
    await run(["pull", "--include-source", "--locale", "en-US"], { cwd: dir });
    expect(readFileSync(path.join(dir, "locales/en-US.json"), "utf8")).toBe('{"a":"hi"}');
    expect((await run(["pull", "--locale", "xx"], { cwd: dir })).stderr).toMatch(/not a locale/);
  });

  it("uses the configured environment and file pattern", async () => {
    Object.assign(routes, projectRoute(), exportRoute({ es: { text: "x", count: 1 } }));
    const dir = sandbox({}, { environment: "staging", files: "i18n/{locale}/app.json" });
    await run(["pull", "--locale", "es"], { cwd: dir });
    expect(existsSync(path.join(dir, "i18n/es/app.json"))).toBe(true);
    expect(requests.find((r) => r.path.endsWith("/export")).query.environment).toBe("staging");
  });
});

describe("push", () => {
  const importRoute = (result) => ({
    [`POST /projects/${PROJECT}/import`]: () =>
      result ?? { created: 2, updated: 0, skipped: 1, invalid: [] },
  });

  it("uploads the source file as keep by default, with the right filename and format", async () => {
    Object.assign(routes, projectRoute(), importRoute());
    const dir = sandbox({ "locales/en-US.json": '{"a":"A","b":"B"}' }, {});
    const r = await run(["push"], { cwd: dir });
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/created 2, updated 0, skipped 1/);
    const sent = requests.find((q) => q.method === "POST");
    expect(sent.body).toMatchObject({
      locale: "en-US",
      format: "json",
      filename: "en-US.json",
      strategy: "keep",
      text: '{"a":"A","b":"B"}',
    });
    expect(requests.filter((q) => q.method === "POST")).toHaveLength(1);
  });

  it("pushes existing translation files with --translations and honours --overwrite", async () => {
    Object.assign(routes, projectRoute(), importRoute());
    const dir = sandbox({ "locales/en-US.json": "{}", "locales/es.json": '{"a":"hola"}' }, {});
    const r = await run(["push", "--translations", "--overwrite"], { cwd: dir });
    expect(r.stdout).toMatch(/de\s+no file/);
    const posts = requests.filter((q) => q.method === "POST");
    expect(posts.map((p) => p.body.locale)).toEqual(["en-US", "es"]);
    expect(posts.every((p) => p.body.strategy === "overwrite")).toBe(true);
  });

  it("reports invalid entries and exits non-zero only with --strict", async () => {
    Object.assign(
      routes,
      projectRoute(),
      importRoute({
        created: 0,
        updated: 0,
        skipped: 0,
        invalid: [{ key: "bad key", reason: "Invalid key name" }],
      }),
    );
    const dir = sandbox({ "locales/en-US.json": "{}" }, {});
    const loose = await run(["push"], { cwd: dir });
    expect(loose.code).toBe(0);
    expect(loose.stdout).toMatch(/bad key: Invalid key name/);
    expect((await run(["push", "--strict"], { cwd: dir })).code).toBe(1);
  });

  it("fails clearly when the source file is missing and sends nothing on --dry-run", async () => {
    Object.assign(routes, projectRoute(), importRoute());
    const empty = sandbox({}, {});
    expect((await run(["push"], { cwd: empty })).stderr).toMatch(/Source file .* not found/);
    const dir = sandbox({ "locales/en-US.json": "{}" }, {});
    const dry = await run(["push", "--dry-run"], { cwd: dir });
    expect(dry.stdout).toMatch(/would push/);
    expect(requests.filter((q) => q.method === "POST")).toHaveLength(0);
  });
});

describe("pretranslate and pseudo-localization", () => {
  it("fills from translation memory and reports the result", async () => {
    Object.assign(routes, projectRoute());
    routes[`POST /projects/${PROJECT}/pre-translate`] = () => ({
      filled: 3,
      by_locale: { es: 2, de: 1 },
      no_match: 4,
      placeholder_mismatch: 1,
    });
    const r = await run(["pretranslate", "--threshold", "90", "--locale", "es,de"], {
      cwd: sandbox({}, {}),
    });
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/Filled 3 strings/);
    expect(r.stdout).toMatch(/1 skipped for placeholder mismatch/);
    expect(requests.find((q) => q.method === "POST").body).toEqual({
      threshold: 90,
      locales: ["es", "de"],
    });
  });

  it("rejects an invalid threshold before calling the API", async () => {
    const r = await run(["pretranslate", "--threshold", "20"], { cwd: sandbox({}, {}) });
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/50 to 100/);
    expect(requests).toHaveLength(0);
  });

  it("pull --pseudo asks for the pseudo-localized source as en-XA", async () => {
    Object.assign(
      routes,
      projectRoute(),
      exportRoute({ "en-XA": { text: '{"a":"[Ĥéļļö]"}', count: 1 } }),
    );
    const dir = sandbox({}, {});
    const r = await run(["pull", "--pseudo"], { cwd: dir });
    expect(r.code).toBe(0);
    expect(readFileSync(path.join(dir, "locales/en-XA.json"), "utf8")).toBe('{"a":"[Ĥéļļö]"}');
    expect(requests.find((q) => q.path.endsWith("/export")).query).toMatchObject({
      locale: "en-XA",
      pseudo: "true",
    });
  });
});

describe("response cache", () => {
  /** A project and export that carry validators the way the real API does. */
  const validated = (text, { cacheControl } = {}) => {
    let etag = '"e1"';
    const reply = (r, body) =>
      r.inm === etag
        ? { status: 304, headers: { etag } }
        : { body, headers: { etag, ...(cacheControl ? { "cache-control": cacheControl } : {}) } };
    return {
      change: (next) => {
        etag = '"e2"';
        text = next;
      },
      routes: {
        ...projectRoute(),
        [`GET /projects/${PROJECT}`]: (r) =>
          reply(r, {
            id: PROJECT,
            name: "web",
            format: "json",
            source_locale: "en-US",
            locales: [
              { locale: "es", is_source: false },
              { locale: "en-US", is_source: true },
            ],
          }),
        [`GET /projects/${PROJECT}/export`]: (r) =>
          reply(r, { filename: "x", mime: "x", text, count: 1 }),
      },
    };
  };

  it("revalidates with If-None-Match, so an unchanged export costs one tiny request", async () => {
    const api = validated('{"a":"hola"}\n');
    Object.assign(routes, api.routes);
    const dir = sandbox({}, {});
    expect((await run(["pull"], { cwd: dir })).code).toBe(0);
    const firstExport = requests.find((r) => r.path.endsWith("/export"));
    expect(firstExport.inm).toBeNull();
    requests = [];
    const second = await run(["pull"], { cwd: dir });
    expect(second.stdout).toMatch(/unchanged/);
    expect(requests.map((r) => [r.path.replace(PROJECT, ":id"), r.inm])).toEqual([
      ["/projects/:id", '"e1"'],
      ["/projects/:id/export", '"e1"'],
    ]);
    // A change on the server is picked up: the validator no longer matches.
    api.change('{"a":"buenas"}\n');
    requests = [];
    const third = await run(["pull"], { cwd: dir });
    expect(third.stdout).toMatch(/wrote/);
    expect(readFileSync(path.join(dir, "locales/es.json"), "utf8")).toBe('{"a":"buenas"}\n');
  });

  it("does not ask the server while a response is fresh", async () => {
    Object.assign(
      routes,
      validated('{"a":"hola"}', { cacheControl: "private, max-age=600" }).routes,
    );
    const dir = sandbox({}, {});
    await run(["pull"], { cwd: dir });
    requests = [];
    expect((await run(["pull"], { cwd: dir })).stdout).toMatch(/unchanged/);
    expect(requests).toEqual([]);
  });

  it("can be turned off, and never writes the API key to the cache", async () => {
    Object.assign(routes, validated("{}").routes);
    const dir = sandbox({}, {});
    await run(["pull", "--no-cache"], { cwd: dir });
    await run(["pull", "--no-cache"], { cwd: dir });
    expect(requests.every((r) => r.inm === null)).toBe(true);
    expect(existsSync(cacheRoot)).toBe(false);
    requests = [];
    await run(["pull"], { cwd: dir, env: { BABLEFY_API_KEY: KEY, BABLEFY_NO_CACHE: "1" } });
    expect(existsSync(cacheRoot)).toBe(false);
    await run(["pull"], { cwd: dir });
    const files = readdirSync(cacheRoot);
    expect(files).toHaveLength(1);
    const stored = readFileSync(path.join(cacheRoot, files[0]), "utf8");
    expect(stored).not.toContain(KEY);
    expect(statSync(path.join(cacheRoot, files[0])).mode & 0o077).toBe(0); // only its owner can read it
  });

  it("clears the cache after a write", async () => {
    Object.assign(routes, validated('{"a":"hola"}').routes, {
      [`POST /projects/${PROJECT}/import`]: () => ({
        created: 0,
        updated: 0,
        skipped: 0,
        invalid: [],
      }),
    });
    const dir = sandbox({ "locales/en-US.json": '{"a":"hi"}' }, { sourceLocale: "en-US" });
    await run(["pull"], { cwd: dir });
    await run(["push"], { cwd: dir });
    requests = [];
    await run(["pull"], { cwd: dir });
    expect(requests.every((r) => r.inm === null)).toBe(true);
  });
});

describe("AI translate and review", () => {
  it("translates in rounds until nothing is left, and says the result needs review", async () => {
    Object.assign(routes, projectRoute());
    let left = 3;
    routes[`POST /projects/${PROJECT}/ai/translate`] = () => {
      const done = Math.min(left, 2);
      left -= done;
      return { translated: done, flagged: 0, skipped: 0, errors: [], remaining: left };
    };
    const r = await run(["translate", "--include-outdated", "--locale", "es,de"], {
      cwd: sandbox({}, {}),
    });
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/Translated 3 strings with AI/);
    expect(r.stdout).toMatch(/need review/);
    const posts = requests.filter((q) => q.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[0].body).toEqual({ locales: ["es", "de"], include_outdated: true });
  });

  it("stops when a round makes no progress and fails with --strict", async () => {
    Object.assign(routes, projectRoute());
    routes[`POST /projects/${PROJECT}/ai/translate`] = () => ({
      translated: 0,
      flagged: 0,
      skipped: 0,
      errors: [{ key_id: "k1", locale: "es", error: "provider timed out" }],
      remaining: 1,
    });
    const r = await run(["translate", "--strict"], { cwd: sandbox({}, {}) });
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/provider timed out/);
    expect(requests.filter((q) => q.method === "POST")).toHaveLength(1);
  });

  it("prints review scores and fails below --fail-under", async () => {
    Object.assign(routes, projectRoute());
    routes[`POST /projects/${PROJECT}/ai/review`] = () => ({
      ai_generated: true,
      remaining: 0,
      reviewed: [
        { translation_id: "t1", locale: "es", score: 95, summary: "Good." },
        { translation_id: "t2", locale: "de", score: 40, summary: "Wrong term." },
      ],
    });
    const r = await run(["review", "--fail-under", "70"], { cwd: sandbox({}, {}) });
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/de\s+40\s+Wrong term/);
    expect(r.stdout).toMatch(/1 scored below 70/);
    expect(r.stdout).toMatch(/Nothing was approved/);
  });

  it("rejects an invalid --fail-under before calling the API", async () => {
    const r = await run(["review", "--fail-under", "x"], { cwd: sandbox({}, {}) });
    expect(r.code).toBe(1);
    expect(requests).toHaveLength(0);
  });
});

describe("self-hosted destination safety", () => {
  it("refuses to resolve a hosted default in self-hosted mode without a trusted destination", () => {
    expect(() =>
      resolveSettings({
        flags: {},
        env: { BABLEFY_DEPLOYMENT_MODE: "self-hosted", BABLEFY_API_KEY: KEY },
        config: { values: {} },
      }),
    ).toThrow(/explicit.*(destination|address)/i);
  });
});

it("rejects API addresses containing embedded credentials without revealing them", () => {
  expect(() =>
    resolveSettings({
      flags: { "api-url": "https://user:secret-value@example.test" },
      env: { BABLEFY_DEPLOYMENT_MODE: "self-hosted" },
      config: { values: {} },
    }),
  ).toThrow(/credentials/i);
  try {
    resolveSettings({
      flags: { "api-url": "https://user:secret-value@example.test" },
      env: {},
      config: { values: {} },
    });
  } catch (error) {
    expect(error.message).not.toContain("secret-value");
  }
});

it("requires a chosen hosted profile before using the implicit hosted endpoint", () => {
  expect(() =>
    resolveSettings({ flags: {}, env: { BABLEFY_API_KEY: KEY }, config: { values: {} } }),
  ).toThrow(/hosted.*explicit|explicit.*destination/i);
  expect(
    resolveSettings({
      flags: {},
      env: { BABLEFY_API_KEY: KEY, BABLEFY_DEPLOYMENT_MODE: "hosted" },
      config: { values: {} },
    }).apiUrl,
  ).toBe("https://bablefy.aliraza432.workers.dev");
});

it("does not reveal sensitive text from invalid or untrusted API addresses", () => {
  for (const [flags, values] of [
    [{ "api-url": "https://user:secret-value@bad host" }, {}],
    [{}, { apiUrl: "https://user:secret-value@example.test" }],
  ]) {
    try {
      resolveSettings({ flags, env: {}, config: { values } });
      throw new Error("expected refusal");
    } catch (error) {
      expect(error.message).not.toContain("secret-value");
    }
  }
});

it("rejects query strings and fragments in an API destination without echoing them", () => {
  for (const address of [
    "https://example.test?token=secret-value",
    "https://example.test/#secret-value",
  ]) {
    try {
      resolveSettings({ flags: { "api-url": address }, env: {}, config: { values: {} } });
      throw new Error("expected refusal");
    } catch (error) {
      expect(error.message).not.toContain("secret-value");
      expect(error.message).not.toBe("expected refusal");
    }
  }
});
