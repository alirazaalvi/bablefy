import { expect, test } from "@playwright/test";
import { accessToken, addKey, createProject, signUpWithOrg, uniqueEmail } from "../support/app";

const JSON_HEADERS = { "content-type": "application/json", "x-lokalize-client": "1" };

test.describe("tenant isolation", () => {
  test("another user never sees an organization's projects, keys or members", async ({
    page,
    browser,
    request,
  }) => {
    const a = uniqueEmail("a");
    await signUpWithOrg(page, a, "Org Alpha");
    await createProject(page, "alpha-secret-project", "es");
    await addKey(page, "alpha.key", "Alpha source text");
    const orgA = (
      await (
        await request.get("/api/public/v1/orgs", {
          headers: { authorization: `Bearer ${await accessToken(request, a)}` },
        })
      ).json()
    ).organizations[0].id as string;

    const context = await browser.newContext();
    const other = await context.newPage();
    const b = uniqueEmail("b");
    await signUpWithOrg(other, b, "Org Beta");
    await other.goto("/projects");
    await expect(other.getByText("0 projects in Org Beta")).toBeVisible();
    await expect(other.getByText("alpha-secret-project")).toHaveCount(0);
    await other.goto("/strings");
    await expect(other.getByText("alpha.key")).toHaveCount(0);
    await other.getByRole("combobox", { name: "Search keys, strings or projects" }).fill("alpha");
    await expect(other.getByText("alpha-secret-project")).toHaveCount(0);
    await context.close();

    // The same boundary holds when calling the data endpoint and the REST API directly with B's token.
    const tokenB = await accessToken(request, b);
    const auth = { authorization: `Bearer ${tokenB}` };
    const keys = await request.post("/api/db", {
      headers: { ...JSON_HEADERS, ...auth },
      data: {
        kind: "query",
        table: "keys",
        op: "select",
        select: "name",
        filters: [{ col: "org_id", op: "eq", val: orgA }],
      },
    });
    expect((await keys.json()).data).toEqual([]);
    const projects = await request.get(`/api/public/v1/orgs/${orgA}/projects`, { headers: auth });
    expect(JSON.stringify(await projects.json())).not.toContain("alpha-secret-project");
    const members = await request.get(`/api/public/v1/orgs/${orgA}/members`, { headers: auth });
    expect(members.ok() ? ((await members.json()).members ?? []) : []).toEqual([]);
    const write = await request.post("/api/db", {
      headers: { ...JSON_HEADERS, ...auth },
      data: {
        kind: "query",
        table: "projects",
        op: "update",
        payload: { name: "hijacked" },
        filters: [{ col: "org_id", op: "eq", val: orgA }],
        returning: true,
      },
    });
    expect((await write.json()).data ?? []).toEqual([]);
  });

  test("the data endpoint rejects anonymous table access and forged tokens", async ({
    request,
  }) => {
    const query = { kind: "query", table: "organizations", op: "select" };
    const anon = await request.post("/api/db", { headers: JSON_HEADERS, data: query });
    expect(anon.status()).toBe(401);
    const forged = await request.post("/api/db", {
      headers: {
        ...JSON_HEADERS,
        authorization:
          "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4Iiwicm9sZSI6ImF1dGhlbnRpY2F0ZWQifQ.AAAA",
      },
      data: query,
    });
    expect(forged.status()).toBe(401);
    const noHeader = await request.post("/api/db", {
      headers: { "content-type": "application/json" },
      data: query,
    });
    expect(noHeader.status()).toBe(400);
  });
});
