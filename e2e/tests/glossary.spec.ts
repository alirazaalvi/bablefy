import { expect, test } from "@playwright/test";
import { createProject, signUpWithOrg, uniqueEmail } from "../support/app";

test.describe("glossary", () => {
  test("adds a term, imports a CSV and exports the glossary", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Glossary Co");
    // Glossary columns follow the organization's project locales, so give it some.
    await createProject(page, "g-proj", "es, de");
    await page.goto("/glossaries");
    await expect(page.getByText("No glossary terms yet")).toBeVisible();

    await page.getByRole("button", { name: "Add term" }).click();
    await page.getByRole("textbox", { name: "Term" }).fill("basket");
    await page.getByRole("textbox", { name: "Part of speech" }).fill("noun");
    await page.getByRole("textbox", { name: "Notes" }).fill("Always say cart");
    await page.getByRole("button", { name: "Save term" }).click();
    await expect(page.getByText("0 terms")).toHaveCount(0);
    await expect(page.getByRole("cell", { name: "basketnoun" })).toBeVisible();

    await page.getByLabel("Import file").setInputFiles({
      name: "terms.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "term,pos,dnt,notes,es,de\ncheckout,noun,false,,pago,Kasse\nBablefy,noun,true,brand,,\n",
      ),
    });
    await expect(page.getByRole("cell", { name: "checkoutnoun" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Bablefynoun" })).toBeVisible();
    await expect(page.getByText(/3 terms/)).toBeVisible();

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "CSV" }).click();
    const csv = await (
      await import("node:fs/promises")
    ).readFile((await (await download).path())!, "utf8");
    expect(csv).toContain("basket");
    expect(csv).toContain("Kasse");
  });
});
