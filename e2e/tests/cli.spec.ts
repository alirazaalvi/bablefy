import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { accessToken, createProject, signUpWithOrg, uniqueEmail } from "../support/app";

const exec = promisify(execFile);
const CLI = path.resolve(import.meta.dirname, "../../cli/bin/bablefy.mjs");

async function bablefy(args: string[], cwd: string, env: Record<string, string>) {
  try {
    const { stdout, stderr } = await exec(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout, stderr };
  } catch (e) {
    const err = e as { code: number; stdout: string; stderr: string };
    return { code: err.code, stdout: err.stdout, stderr: err.stderr };
  }
}

async function apiKey(request: APIRequestContext, token: string, org: string, scopes: string[]) {
  const res = await request.post("/api/db", {
    headers: {
      "content-type": "application/json",
      "x-lokalize-client": "1",
      authorization: `Bearer ${token}`,
    },
    data: {
      kind: "rpc",
      name: "create_api_key",
      args: { _org: org, _name: `cli-${scopes.join("-")}`, _scopes: scopes },
    },
  });
  return (await res.json()).data.key as string;
}

test.describe("bablefy CLI", () => {
  test("pushes source strings and translations, then pulls approved translations back", async ({
    page,
    request,
    baseURL,
  }) => {
    const email = uniqueEmail("cli");
    await signUpWithOrg(page, email, "Cli Co");
    await createProject(page, "cli-app", "es, de");
    await page.getByRole("link", { name: /cli-app/ }).click();
    const projectId = page.url().split("/").pop()!;
    const token = await accessToken(request, email);
    const orgs = (
      await (
        await request.get("/api/public/v1/orgs", { headers: { authorization: `Bearer ${token}` } })
      ).json()
    ).organizations as { id: string }[];
    const key = await apiKey(request, token, orgs[0]!.id, ["read", "write"]);

    const dir = mkdtempSync(path.join(os.tmpdir(), "bablefy-e2e-cli-"));
    const cacheDir = mkdtempSync(path.join(os.tmpdir(), "bablefy-e2e-cli-cache-"));
    const env = { BABLEFY_API_KEY: key, BABLEFY_API_URL: baseURL!, BABLEFY_CACHE_DIR: cacheDir };
    mkdirSync(path.join(dir, "locales"));
    writeFileSync(
      path.join(dir, "locales/en-US.json"),
      JSON.stringify({ "home.title": "Welcome", "home.cta": "Get started" }),
    );
    writeFileSync(
      path.join(dir, "locales/es.json"),
      JSON.stringify({ "home.title": "Bienvenido", "home.cta": "Empezar" }),
    );

    const init = await bablefy(["init", "--project", projectId], dir, env);
    expect(init.code, init.stderr).toBe(0);
    expect(JSON.parse(readFileSync(path.join(dir, "bablefy.json"), "utf8"))).toMatchObject({
      project: projectId,
      sourceLocale: "en-US",
      format: "json",
    });

    const projects = await bablefy(["projects"], dir, env);
    expect(projects.stdout).toContain("cli-app");

    // Source strings become keys.
    const push = await bablefy(["push"], dir, env);
    expect(push.code, push.stderr).toBe(0);
    expect(push.stdout).toMatch(/created 2/);
    await page.goto("/strings");
    await expect(page.getByText("home.title").first()).toBeVisible();

    // Nothing is approved yet, so a plain pull has nothing to write.
    const empty = await bablefy(["pull", "--locale", "es"], dir, env);
    expect(empty.stdout).toMatch(/no approved translations yet/);
    expect(existsSync(path.join(dir, "locales/es.json.pulled"))).toBe(false);

    // Translations arrive as drafts.
    const pushTr = await bablefy(["push", "--translations"], dir, env);
    expect(pushTr.stdout).toMatch(/es\s+created 2/);
    await page.reload();
    await expect(page.getByRole("button", { name: "Draft 2" })).toBeVisible();

    // A reviewer approves them in the app; only then does `pull` return them.
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Submit drafts" }).click();
    await page
      .getByRole("dialog", { name: "Submit drafts for review" })
      .getByRole("button", { name: "Submit 2" })
      .click();
    await expect(page.getByRole("button", { name: "In Review 2" })).toBeVisible();
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Approve reviewed" }).click();
    await page
      .getByRole("dialog", { name: "Approve reviewed translations" })
      .getByRole("button", { name: /^Approve/ })
      .click();
    await expect(page.getByRole("button", { name: "Approved 2" })).toBeVisible();

    mkdirSync(path.join(dir, "out"));
    writeFileSync(
      path.join(dir, "bablefy.json"),
      JSON.stringify({
        ...JSON.parse(readFileSync(path.join(dir, "bablefy.json"), "utf8")),
        files: "out/{locale}.json",
      }),
    );
    const pull = await bablefy(["pull"], dir, env);
    expect(pull.code, pull.stderr).toBe(0);
    expect(JSON.parse(readFileSync(path.join(dir, "out/es.json"), "utf8"))).toEqual({
      "home.cta": "Empezar",
      "home.title": "Bienvenido",
    });
    expect(existsSync(path.join(dir, "out/de.json"))).toBe(false);
    expect((await bablefy(["pull"], dir, env)).stdout).toMatch(/unchanged/);
    // The export was kept with the server's validator, so the repeat pull above was a 304, and the key is not stored.
    const stored = readdirSync(cacheDir).map((f) => readFileSync(path.join(cacheDir, f), "utf8"));
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatch(/"etag":"\\?"[a-f0-9]{32}\\?"/);
    expect(stored[0]).not.toContain(key);
    expect((await bablefy(["pull", "--no-cache"], dir, env)).stdout).toMatch(/unchanged/);
  });

  test("a read-only key can pull but not push, and bad credentials fail with a clear message", async ({
    page,
    request,
    baseURL,
  }) => {
    const email = uniqueEmail("cli-ro");
    await signUpWithOrg(page, email, "Readonly Co");
    await createProject(page, "ro-app", "es");
    await page.getByRole("link", { name: /ro-app/ }).click();
    const projectId = page.url().split("/").pop()!;
    const token = await accessToken(request, email);
    const orgs = (
      await (
        await request.get("/api/public/v1/orgs", { headers: { authorization: `Bearer ${token}` } })
      ).json()
    ).organizations as { id: string }[];
    const readKey = await apiKey(request, token, orgs[0]!.id, ["read"]);
    const dir = mkdtempSync(path.join(os.tmpdir(), "bablefy-e2e-cli-"));
    mkdirSync(path.join(dir, "locales"));
    writeFileSync(path.join(dir, "locales/en-US.json"), '{"a.b":"x"}');
    const common = ["--project", projectId];

    const denied = await bablefy(["push", ...common], dir, {
      BABLEFY_API_KEY: readKey,
      BABLEFY_API_URL: baseURL!,
      BABLEFY_CACHE_DIR: path.join(dir, ".cache"),
    });
    expect(denied.code).toBe(2);
    expect(denied.stderr).toMatch(/write scope/);

    const pullOk = await bablefy(["pull", "--locale", "es", ...common], dir, {
      BABLEFY_API_KEY: readKey,
      BABLEFY_API_URL: baseURL!,
      BABLEFY_CACHE_DIR: path.join(dir, ".cache"),
    });
    expect(pullOk.code, pullOk.stderr).toBe(0);

    const bad = await bablefy(["projects"], dir, {
      BABLEFY_API_KEY: "lk_deadbeef_nope",
      BABLEFY_API_URL: baseURL!,
      BABLEFY_CACHE_DIR: path.join(dir, ".cache"),
    });
    expect(bad.code).toBe(2);
    expect(bad.stderr).toMatch(/Invalid or revoked API key/);
  });
});
