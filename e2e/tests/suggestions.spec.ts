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

test.describe("issue links", () => {
  test("links a tracker issue to a string, rejects insecure URLs, and unlinks", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Issue Co");
    await createProject(page, "iss-app", "es");
    await addKey(page, "iss.one", "Hello");
    await page.goto("/strings");
    await page
      .getByRole("row", { name: /^iss\.one\b/ })
      .getByRole("button", { name: "Edit" })
      .click();
    const editor = page.getByRole("dialog", { name: "iss.one" });
    await editor.getByRole("tab", { name: "Issues" }).click();
    await expect(editor.getByText("No linked issues.")).toBeVisible();

    await editor.getByRole("textbox", { name: "Issue URL" }).fill("http://insecure.example/1");
    await editor.getByRole("button", { name: "Link", exact: true }).click();
    await expect(page.getByText(/https/).first()).toBeVisible();

    await editor
      .getByRole("textbox", { name: "Issue URL" })
      .fill("https://github.com/o/r/issues/9");
    await editor.getByRole("button", { name: "Link", exact: true }).click();
    const link = editor.getByRole("link", { name: "https://github.com/o/r/issues/9" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("rel", /noopener/);
    await expect(editor.getByRole("button", { name: /Create issue in/ })).toHaveCount(0);

    await editor.getByRole("button", { name: /Unlink/ }).click();
    await expect(editor.getByText("No linked issues.")).toBeVisible();
  });
});
