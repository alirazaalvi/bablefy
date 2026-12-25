import { expect, test } from "@playwright/test";
import { addKey, createProject, signUpVerifiedWithOrg, uniqueEmail } from "../support/app";

test("only an opted-in key with its own screenshot receives visual context", async ({ page }) => {
  await signUpVerifiedWithOrg(page, uniqueEmail(), "Visual Co");
  await createProject(page, "visual-app", "es");
  await addKey(page, "first", "Welcome");
  await addKey(page, "second", "Submit");
  await addKey(page, "third", "Goodbye");
  const sharing = page.getByRole("switch", { name: "Share screenshots for AI translation" });
  async function translate(key: string, upload: boolean, shared: boolean) {
    await page.goto("/strings");
    await page
      .getByRole("row", { name: new RegExp("^" + key + "\\b") })
      .getByRole("button", { name: "Edit" })
      .click();
    const editor = page.getByRole("dialog", { name: key });
    if (upload) {
      await expect(editor.getByRole("button", { name: "Screenshot", exact: true })).toBeEnabled();
      await editor.getByLabel("Upload screenshot").setInputFiles({
        name: "context.png",
        mimeType: "image/png",
        buffer: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        ),
      });
      await expect(page.getByText("Screenshot added")).toBeVisible();
    }
    await editor.getByRole("button", { name: "Translate with AI" }).click();
    await expect(page.getByText(/Translated with AI/)).toBeVisible();
    await editor.getByRole("tab", { name: "AI review" }).click();
    await expect(editor.getByRole("region", { name: "How this was produced" })).toContainText(
      shared ? /Context given: screenshot/ : /No screenshot supplied/,
    );
  }
  await translate("first", true, false);
  await page.goto("/settings");
  await expect(sharing).not.toBeChecked();
  await sharing.click();
  await expect(sharing).toBeChecked();
  await translate("second", true, true);
  await translate("third", false, false);
  await page.goto("/settings");
  await sharing.click();
  await expect(sharing).not.toBeChecked();
});
