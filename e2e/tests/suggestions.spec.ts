import { expect, test } from "@playwright/test";
import { addKey, createProject, signUpWithOrg, uniqueEmail } from "../support/app";

test.describe("suggestions", () => {
  test("suggests a translation, cannot vote on it, and accepting makes it the draft", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Suggest Co");
    await createProject(page, "sug-app", "es");
    await addKey(page, "sug.hello", "Hello");
    await page.goto("/strings");
    await page
      .getByRole("row", { name: /^sug\.hello\b/ })
      .getByRole("button", { name: "Edit" })
      .click();
    const editor = page.getByRole("dialog", { name: "sug.hello" });
    await editor.getByRole("tab", { name: "Suggestions" }).click();
    await expect(editor.getByText("No open suggestions.")).toBeVisible();

    await editor.getByRole("textbox", { name: "Suggest a translation" }).fill("Hola");
    await editor.getByRole("button", { name: "Suggest", exact: true }).click();
    await expect(editor.getByText("Hola", { exact: true }).last()).toBeVisible();
    await expect(editor.getByRole("button", { name: "Upvote suggestion" })).toBeDisabled();
    await expect(editor.getByLabel("Score")).toHaveText("0");

    await editor.getByRole("textbox", { name: "Suggest a translation" }).fill("Hola");
    await editor.getByRole("button", { name: "Suggest", exact: true }).click();
    await expect(page.getByText("This suggestion already exists")).toBeVisible();

    await editor.getByRole("button", { name: "Accept" }).click();
    await expect(page.getByText("Suggestion accepted as a draft")).toBeVisible();
    await expect(editor.getByText("No open suggestions.")).toBeVisible();
    await expect(editor.getByRole("textbox", { name: "Translation (es)" })).toHaveValue("Hola");
  });
});
