import { expect, test } from "@playwright/test";
import { accessToken, addKey, createProject, signUpWithOrg, uniqueEmail } from "../support/app";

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
});
