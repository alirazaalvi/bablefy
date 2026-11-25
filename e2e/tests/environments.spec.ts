import { expect, test } from "@playwright/test";
import { addKey, createProject, signUpWithOrg, uniqueEmail } from "../support/app";

test.describe("environments", () => {
  test("the shortcut beside the switcher opens the environment settings, up to ten of them", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Limit Co");
    await page.getByRole("link", { name: "Manage environments" }).click();
    await expect(page).toHaveURL(/\/settings#environments$/);
    const panel = page.getByRole("region", { name: "Environments" });
    await expect(panel).toBeInViewport();
    for (let n = 4; n <= 10; n++) {
      await panel.getByRole("textbox", { name: "New environment" }).fill(`Extra ${n}`);
      await panel.getByRole("button", { name: "Add environment" }).click();
      await expect(panel.getByRole("listitem")).toHaveCount(n);
    }
    await expect(
      panel.getByText("An organization can have at most 10 environments."),
    ).toBeVisible();
    await expect(panel.getByRole("textbox", { name: "New environment" })).toBeDisabled();
    await expect(panel.getByRole("button", { name: "Add environment" })).toBeDisabled();
  });

  test("an owner adds, renames and removes environments, and strings stay separate", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Env Co");
    await createProject(page, "env-app", "es");
    await addKey(page, "live.only", "Live");

    await page.goto("/settings");
    const panel = page.getByRole("region", { name: "Environments" });
    await expect(panel.getByRole("listitem")).toHaveCount(3);
    await panel.getByRole("textbox", { name: "New environment" }).fill("QA Europe");
    await panel.getByRole("button", { name: "Add environment" }).click();
    await expect(panel.getByRole("listitem")).toHaveCount(4);
    await expect(panel.getByText("qa-europe")).toBeVisible();

    // The switcher offers it, and a string added there does not show up in production.
    const switcher = page.getByRole("group", { name: "Environment" });
    await switcher.getByRole("button", { name: "QA Europe" }).click();
    await page.goto("/strings");
    await expect(page.getByRole("row", { name: /^live\.only/ })).toHaveCount(0);
    await addKey(page, "qa.only", "Quality");

    await page.goto("/settings");
    await panel.getByRole("button", { name: "Edit QA Europe" }).click();
    const edit = page.getByRole("dialog", { name: "Edit QA Europe" });
    await edit.getByLabel("Name").fill("UAT");
    await edit.getByLabel("Identifier").fill("uat");
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(switcher.getByRole("button", { name: "UAT" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.goto("/strings");
    await expect(page.getByRole("row", { name: /^qa\.only/ })).toBeVisible();

    await page.goto("/settings");
    await panel.getByRole("button", { name: "Remove UAT" }).click();
    const remove = page.getByRole("dialog", { name: "Remove UAT?" });
    await expect(remove).toContainText("1 string");
    await expect(remove.getByRole("button", { name: "Remove environment" })).toBeDisabled();
    await remove.getByRole("textbox").fill("uat");
    await remove.getByRole("button", { name: "Remove environment" }).click();
    await expect(panel.getByRole("listitem")).toHaveCount(3);
    await expect(switcher.getByRole("button", { name: "Production" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Defaults can go too, once another environment is the default.
    await panel.getByRole("button", { name: "Make Staging the default" }).click();
    await panel.getByRole("button", { name: "Remove Production" }).click();
    const last = page.getByRole("dialog", { name: "Remove Production?" });
    await last.getByRole("textbox").fill("production");
    await last.getByRole("button", { name: "Remove environment" }).click();
    await expect(panel.getByRole("listitem")).toHaveCount(2);
  });
});
