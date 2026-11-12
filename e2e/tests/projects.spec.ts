import { expect, test } from "@playwright/test";
import { createProject, signUpWithOrg, uniqueEmail } from "../support/app";

test.describe("projects", () => {
  test("creates a project with target locales and shows it on the projects page and dashboard", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Proj Co");
    await createProject(page, "web-app", "es, de, ja");
    await expect(page.getByRole("link", { name: /web-app.*0 keys.*3 locales/ })).toBeVisible();
    await expect(page.getByText("1 projects in Proj Co")).toBeVisible();
    await page.goto("/");
    await expect(page.getByText(/Proj Co · 1 projects/)).toBeVisible();
  });

  test("picks languages by name from a list, and still accepts any custom code", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Picker Co");
    await page.goto("/projects");
    await page.getByRole("button", { name: "New project" }).click();
    await page.getByRole("textbox", { name: "Name" }).fill("picker-app");

    const targets = page.getByRole("combobox", { name: "Target locales" });
    await targets.click();
    await expect(page.getByRole("option", { name: /^Spanish\s*es$/ })).toBeVisible(); // popular languages on focus
    await targets.fill("spani");
    await page.getByRole("option", { name: /^Spanish\s*es$/ }).click();
    await expect(targets).toHaveValue("es, ");
    await targets.pressSequentially("germ");
    await page.getByRole("option", { name: /^German\s*de$/ }).click();
    await expect(targets).toHaveValue("es, de, ");
    await targets.pressSequentially("tlh");
    await page.getByRole("option", { name: /Use “tlh”/ }).click(); // a custom code outside the list
    await expect(page.getByText("Spanish (es) · German (de)")).toBeVisible();
    await targets.press("Escape");
    // The first Escape closes only the suggestion list; the dialog stays open.
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
    await page.getByRole("button", { name: "Create project" }).click();
    await expect(page.getByRole("link", { name: /picker-app.*3 locales/ })).toBeVisible();

    await page.getByRole("link", { name: /picker-app/ }).click();
    const add = page.getByRole("combobox", { name: "New locale" });
    await add.fill("portu");
    await expect(page.getByRole("option", { name: /^Portuguese\s*pt$/ })).toBeVisible();
    await page.getByRole("option", { name: /Portuguese \(Brazil\)/ }).click();
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await page.getByRole("button", { name: "Add locale" }).click();
    await expect(page.getByRole("button", { name: "Remove pt-BR" })).toBeVisible();
    // Languages already in the project are not offered again.
    await add.fill("spani");
    await expect(page.getByRole("option", { name: /^Spanish\s*es$/ })).toHaveCount(0);
  });

  test("opens a project, renames it and manages its locales", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Detail Co");
    await createProject(page, "mobile-app", "fr, pt-BR");
    await page.getByRole("link", { name: /mobile-app/ }).click();
    await expect(page.getByRole("heading", { name: "mobile-app", level: 1 })).toBeVisible();
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("button", { name: "Remove pt-BR" })).toBeVisible();

    await page.getByRole("textbox", { name: "Name" }).first().fill("mobile-app-v2");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("heading", { name: "mobile-app-v2", level: 1 })).toBeVisible();

    await page.getByRole("combobox", { name: "New locale" }).fill("it");
    await page.getByRole("combobox", { name: "New locale" }).press("Escape");
    await page.getByRole("button", { name: "Add locale" }).click();
    await expect(page.getByText("Locale added")).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove it" })).toBeVisible();

    await page.getByRole("button", { name: "Remove fr" }).click();
    await page
      .getByRole("dialog", { name: "Remove fr?" })
      .getByRole("button", { name: "Remove locale" })
      .click();
    await expect(page.getByText("Locale removed")).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove fr" })).toHaveCount(0);
    await page.goto("/projects");
    await expect(page.getByRole("link", { name: /mobile-app-v2.*2 locales/ })).toBeVisible();
  });

  test("enforces the plan's active-project limit with a clear message", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Limit Co");
    for (const n of ["p-one", "p-two", "p-three"]) await createProject(page, n, "es");
    await page.getByRole("button", { name: "New project" }).click();
    await page.getByRole("textbox", { name: "Name" }).fill("p-four");
    await page.getByRole("combobox", { name: "Target locales" }).fill("es");
    await page.getByRole("combobox", { name: "Target locales" }).press("Escape");
    await page.getByRole("button", { name: "Create project" }).click();
    await expect(page.getByText(/limit|upgrade|plan/i).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /p-four/ })).toHaveCount(0);
  });

  test("archives a project and restores it", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Archive Co");
    await createProject(page, "old-app", "es");
    await page.getByRole("link", { name: /old-app/ }).click();
    await page.getByRole("button", { name: "Archive project" }).click();
    const dialog = page.getByRole("alertdialog");
    if (await dialog.isVisible().catch(() => false))
      await dialog.getByRole("button", { name: /archive/i }).click();
    await page.goto("/projects");
    await expect(page.getByRole("link", { name: /old-app/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Archived" }).click();
    await expect(page.getByRole("link", { name: /old-app/ })).toBeVisible();
    await page.getByRole("link", { name: /old-app/ }).click();
    await page
      .getByRole("button", { name: /Restore/ })
      .first()
      .click();
    await page.goto("/projects");
    await expect(page.getByRole("link", { name: /old-app/ })).toBeVisible();
  });
});
