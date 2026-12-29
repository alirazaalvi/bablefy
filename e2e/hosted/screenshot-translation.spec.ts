import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createProject, signIn } from "../support/app";

test("hosted screenshot translation honors sharing and uses the organization provider", async ({
  page,
}) => {
  const {
    HOSTED_VISUAL_EMAIL: email,
    HOSTED_VISUAL_PASSWORD: password,
    HOSTED_VISUAL_ORG_ID: orgId,
    HOSTED_VISUAL_PROVIDER: provider,
  } = process.env;
  if (!email || !password || !orgId || !provider || !["openai", "anthropic"].includes(provider)) {
    throw new Error("Set the isolated test account, organization ID and expected provider.");
  }

  const login = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/auth/signin" &&
      response.request().method() === "POST",
  );
  await signIn(page, email, password);
  const loginResponse = await login;
  expect(loginResponse.ok(), "Test sign-in").toBe(true);
  const { access_token: token } = await loginResponse.json();
  expect(typeof token === "string" && token.length > 0, "Test session established").toBe(true);
  try {
    const response = await page.request.get("/api/public/v1/orgs", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.ok(), "Discover test organization").toBe(true);
    const { organizations } = (await response.json()) as { organizations: { id: string }[] };
    expect(
      organizations.length === 1 && organizations[0]?.id === orgId,
      "The account must belong exclusively to the designated test organization",
    ).toBe(true);

    const project = `visual-smoke-${randomUUID().slice(0, 12)}`;
    const sharing = page.getByRole("switch", { name: "Share screenshots for AI translation" });
    await page.goto("/settings");
    await expect(sharing).not.toBeChecked();

    await createProject(page, project, "de");
    const link = page.getByRole("link", { name: new RegExp(project) });
    const projectPath = await link.getAttribute("href");
    if (!projectPath?.startsWith("/projects/")) throw new Error("Missing test project link.");
    let enabledSharing = false;
    try {
      const fixture = await page.context().newPage();
      let png: Buffer;
      try {
        await fixture.setViewportSize({ width: 640, height: 280 });
        await fixture.setContent(
          '<body style="font:24px sans-serif;background:#f0f5ff;margin:32px"><b>Bird guide</b><p>Wetlands / Long-legged birds</p><h1>Crane</h1></body>',
        );
        png = await fixture.screenshot({ type: "png" });
      } finally {
        await fixture.close();
      }

      async function translate(suffix: string, attach: boolean, included: boolean) {
        const name = `${project}-${suffix}`;
        await page.goto("/strings");
        await page.getByLabel("Project", { exact: true }).selectOption({ label: project });
        await page.getByRole("button", { name: "Add Key" }).first().click();
        const form = page.getByRole("dialog", { name: "Add key" });
        await form.getByLabel("Project", { exact: true }).selectOption({ label: project });
        await form.getByRole("textbox", { name: "Key name" }).fill(name);
        await form.getByRole("textbox", { name: "Source text" }).fill("Crane");
        await form.getByRole("button", { name: "Create key" }).click();
        await expect(form).toBeHidden();
        await page
          .getByRole("row", { name: new RegExp(`^${name}\\b`) })
          .getByRole("button", { name: "Edit" })
          .click();
        const editor = page.getByRole("dialog", { name });
        if (attach) {
          await expect(
            editor.getByRole("button", { name: "Screenshot", exact: true }),
          ).toBeEnabled();
          await editor.getByLabel("Upload screenshot").setInputFiles({
            name: "synthetic-bird-guide.png",
            mimeType: "image/png",
            buffer: png,
          });
          await expect(page.getByText("Screenshot added")).toBeVisible();
          await editor.getByRole("button", { name: "Layout preview" }).click();
          const image = editor.getByRole("img", { name: "Attached screenshot for layout" });
          await expect
            .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
            .toBe(640);
        }
        await editor.getByRole("button", { name: "Translate with AI" }).click();
        await expect(page.getByText(/Translated with AI/)).toBeVisible({ timeout: 45_000 });
        if (included)
          await expect(editor.getByLabel("Translation (de)")).toHaveValue(/\bKranich\b/i);
        await editor.getByRole("tab", { name: "AI review" }).click();
        const provenance = editor.getByRole("region", { name: "How this was produced" });
        await expect(provenance).toContainText(`(${provider}, organization key)`);
        await expect(provenance).toContainText(
          included ? /Context given: screenshot/ : /No screenshot supplied/,
        );
      }

      await translate("disabled", true, false);
      await page.goto("/settings");
      await expect(sharing).not.toBeChecked();
      enabledSharing = true;
      await sharing.click();
      await expect(sharing).toBeChecked();
      await translate("missing", false, false);
      await translate("enabled", true, true);
    } finally {
      try {
        if (enabledSharing) {
          await page.goto("/settings");
          if ((await sharing.getAttribute("aria-checked")) === "true") await sharing.click();
          await expect(sharing).not.toBeChecked();
        }
      } finally {
        await page.goto(projectPath);
        await page.getByRole("button", { name: "Archive project" }).click();
        await expect(page.getByRole("button", { name: "Restore project" })).toBeVisible();
      }
    }
  } finally {
    const logout = await page.request.post("/api/auth/signout", {
      headers: { authorization: `Bearer ${token}`, "x-lokalize-client": "1" },
      data: {},
    });
    expect(logout.ok(), "Test session ended").toBe(true);
  }
});
