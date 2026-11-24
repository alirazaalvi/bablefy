import { expect, test } from "@playwright/test";
import { accessToken, addKey, createProject, signUpWithOrg, uniqueEmail } from "../support/app";
import { createApiKey } from "../support/mcp";

test.describe("REST API", () => {
  test("creates an API key in Settings and uses it; read keys cannot write; revoking stops access", async ({
    page,
    request,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Api Co");
    await createProject(page, "api-project", "es");
    await addKey(page, "api.key", "From the API");
    await page.goto("/settings");
    await page.getByRole("button", { name: "Create API key" }).click();
    await page.getByRole("dialog").getByRole("textbox", { name: /name/i }).fill("ci-read");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Create/ })
      .last()
      .click();
    const reveal = page.getByRole("dialog", { name: "Copy your API key" });
    const key = await reveal.getByRole("textbox", { name: "API key" }).inputValue();
    expect(key).toMatch(/^lk_[A-Za-z0-9_]+$/);
    await reveal.getByRole("button", { name: "Close" }).click();

    const auth = { authorization: `Bearer ${key}` };
    const projects = await request.get("/api/public/v1/projects", { headers: auth });
    expect(projects.status()).toBe(200);
    const list = (await projects.json()).projects as {
      id: string;
      name: string;
      key_count: number;
    }[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "api-project", key_count: 1 });

    const keys = await request.get(`/api/public/v1/projects/${list[0]!.id}/keys`, {
      headers: auth,
    });
    expect((await keys.json()).keys[0]).toMatchObject({
      name: "api.key",
      source_text: "From the API",
    });

    const write = await request.post(`/api/public/v1/projects/${list[0]!.id}/keys`, {
      headers: auth,
      data: { name: "x.y", source_text: "z" },
    });
    expect(write.status()).toBe(403);

    await page.getByRole("button", { name: "Revoke ci-read" }).click();
    await expect(page.getByText("revoked", { exact: true })).toBeVisible();
    await expect
      .poll(async () => (await request.get("/api/public/v1/projects", { headers: auth })).status())
      .toBe(401);
  });

  test("serves the OpenAPI description and rejects bad credentials", async ({ request }) => {
    const doc = await (await request.get("/api/public/v1/openapi.json")).json();
    expect(doc.info.title).toBe("Bablefy API");
    expect(Object.keys(doc.paths).length).toBeGreaterThan(30);
    expect((await request.get("/api/public/v1/projects")).status()).toBe(401);
    expect(
      (
        await request.get("/api/public/v1/projects", {
          headers: { authorization: "Bearer lk_nope" },
        })
      ).status(),
    ).toBe(401);
  });

  test("user access tokens work against the REST API and respect permissions", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail();
    await signUpWithOrg(page, email, "Token Co");
    const headers = { authorization: `Bearer ${await accessToken(request, email)}` };
    const orgs = (await (await request.get("/api/public/v1/orgs", { headers })).json())
      .organizations as { id: string; name: string }[];
    expect(orgs.map((o) => o.name)).toEqual(["Token Co"]);
    const created = await request.post(`/api/public/v1/orgs/${orgs[0]!.id}/projects`, {
      headers,
      data: { name: "rest-made", format: "json", source_locale: "en-US", target_locales: ["es"] },
    });
    expect(created.status()).toBe(201);
    const invalid = await request.post(`/api/public/v1/orgs/${orgs[0]!.id}/projects`, {
      headers,
      data: { name: "", format: "docx" },
    });
    expect(invalid.status()).toBe(400);
    await page.goto("/projects");
    await expect(page.getByRole("link", { name: /rest-made/ })).toBeVisible();
  });

  test("creates a key that expires, rotates it without downtime and revokes the old one", async ({
    page,
    request,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Rotate Co");
    await createProject(page, "rot-project", "es");
    await page.goto("/settings");
    await page.getByRole("button", { name: "Create API key" }).click();
    await page.getByRole("dialog").getByRole("textbox", { name: /name/i }).fill("deploy");
    await page.getByLabel("Expires").selectOption("90");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Create/ })
      .last()
      .click();
    const reveal = page.getByRole("dialog", { name: "Copy your API key" });
    const oldKey = await reveal.getByRole("textbox", { name: "API key" }).inputValue();
    await reveal.getByRole("button", { name: "Close" }).click();
    await expect(page.getByText(/expires \d/)).toBeVisible();
    const projects = (key: string) =>
      request.get("/api/public/v1/projects", { headers: { authorization: `Bearer ${key}` } });
    expect((await projects(oldKey)).status()).toBe(200);

    await page.getByRole("button", { name: "Rotate deploy" }).click();
    const rotated = page.getByRole("dialog", { name: "Copy your API key" });
    const newKey = await rotated.getByRole("textbox", { name: "API key" }).inputValue();
    expect(newKey).not.toBe(oldKey);
    await rotated.getByRole("button", { name: "Close" }).click();
    // Both keys work during the 24 hour overlap, so a deployment can switch over without downtime.
    expect((await projects(newKey)).status()).toBe(200);
    expect((await projects(oldKey)).status()).toBe(200);
    await expect(page.getByText(/replaced · stops/)).toBeVisible();

    // The list shows the newest key first; revoke the old (replaced) one right away.
    await page.getByRole("button", { name: "Revoke deploy" }).last().click();
    expect((await projects(newKey)).status()).toBe(200);
    await expect.poll(async () => (await projects(oldKey)).status()).toBe(401);
  });
});

test.describe("HTTP caching", () => {
  test("the API answers a repeat read with 304, notices changes, and never caches writes", async ({
    page,
    request,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Cache Co");
    await createProject(page, "cache-app", "es");
    await addKey(page, "cache.one", "One");
    const key = await createApiKey(page, "cache", ["read", "write"]);
    const auth = { authorization: `Bearer ${key}` };

    const first = await request.get("/api/public/v1/projects", { headers: auth });
    expect(first.status()).toBe(200);
    const etag = first.headers()["etag"]!;
    expect(etag).toMatch(/^"[a-f0-9]{32}"$/);
    // Data that belongs to one caller: shared caches may not keep it, and every use is checked first.
    expect(first.headers()["cache-control"]).toBe("private, no-cache");
    expect(first.headers()["vary"]).toBe("Authorization");

    const same = await request.get("/api/public/v1/projects", {
      headers: { ...auth, "if-none-match": etag },
    });
    expect(same.status()).toBe(304);
    expect(await same.text()).toBe("");
    expect(same.headers()["etag"]).toBe(etag);
    // The validator is for this key's data: another caller's request is never answered 304 by it.
    expect(
      (
        await request.get("/api/public/v1/projects", { headers: { "if-none-match": etag } })
      ).status(),
    ).toBe(401);

    const projectId = ((await first.json()).projects as { id: string }[])[0]!.id;
    const created = await request.post(`/api/public/v1/projects/${projectId}/keys`, {
      headers: auth,
      data: { name: "cache.two", source_text: "Two" },
    });
    expect(created.status()).toBe(201);
    expect(created.headers()["cache-control"]).toBe("no-store");
    expect(created.headers()["etag"]).toBeUndefined();

    // The project now has another key, so its validator has to change.
    const keys = await request.get(`/api/public/v1/projects/${projectId}/keys`, { headers: auth });
    const keysTag = keys.headers()["etag"]!;
    await request.post(`/api/public/v1/projects/${projectId}/keys`, {
      headers: auth,
      data: { name: "cache.three", source_text: "Three" },
    });
    const after = await request.get(`/api/public/v1/projects/${projectId}/keys`, {
      headers: { ...auth, "if-none-match": keysTag },
    });
    expect(after.status()).toBe(200);
    expect(after.headers()["etag"]).not.toBe(keysTag);
    expect(((await after.json()).keys as unknown[]).length).toBe(3);

    const errors = await request.get("/api/public/v1/nope", { headers: auth });
    expect(errors.status()).toBe(404);
    expect(errors.headers()["cache-control"]).toBe("no-store");
  });

  test("over-the-air files are public, revalidate with 304 and can be served stale", async ({
    page,
    request,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Ota Cache Co");
    await createProject(page, "ota-cache", "es");
    await addKey(page, "ota.hi", "Hi");
    await page.getByRole("link", { name: "Projects" }).click();
    await page.getByRole("link", { name: /ota-cache/ }).click();
    await page.getByLabel("Distribution name").fill("web");
    await page.getByRole("button", { name: "Create distribution" }).click();
    const url = await page
      .getByRole("dialog", { name: "Your distribution URL" })
      .getByLabel("Distribution URL")
      .inputValue();
    for (const file of ["manifest.json", "en-US.json"]) {
      const res = await request.get(`${url}/${file}`);
      expect(res.status()).toBe(200);
      const cc = res.headers()["cache-control"]!;
      expect(cc).toContain("public");
      expect(cc).toContain("max-age=60");
      expect(cc).toContain("stale-while-revalidate");
      expect(cc).toContain("stale-if-error");
      const etag = res.headers()["etag"]!;
      for (const header of [etag, `W/${etag}`, `"x", ${etag}`, "*"]) {
        const again = await request.get(`${url}/${file}`, { headers: { "if-none-match": header } });
        expect(again.status(), `${file} with If-None-Match: ${header}`).toBe(304);
      }
      expect(
        (await request.get(`${url}/${file}`, { headers: { "if-none-match": '"other"' } })).status(),
      ).toBe(200);
    }
  });
});
