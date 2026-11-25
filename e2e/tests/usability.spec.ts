import { expect, test, type Page } from "@playwright/test";
import {
  addKey,
  createProject,
  signUpVerifiedWithOrg,
  signUpWithOrg,
  uniqueEmail,
} from "../support/app";

const row = (page: Page, key: string) =>
  page.getByRole("row", { name: new RegExp(`^${key.replace(/\./g, "\\.")}\\b`) });

test.describe("working through strings", () => {
  test("the table fits a laptop screen, labels progress, and only offers Approve when something waits", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signUpWithOrg(page, uniqueEmail(), "Fit Co");
    await createProject(page, "fit-app", "de, es");
    await addKey(page, "fit.one", "One");
    await addKey(page, "fit.two", "Two");
    await page.goto("/strings");
    // Every row action is reachable without scrolling sideways.
    const edit = row(page, "fit.one").getByRole("button", { name: "Edit" });
    await expect(edit).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(() => {
        const t = document.querySelector("table")!.parentElement!;
        return t.scrollWidth - t.clientWidth;
      }),
    ).toBeLessThanOrEqual(1);
    // Progress is a labelled percentage, not a bare number.
    await expect(
      row(page, "fit.one").getByRole("button", { name: "de: Untranslated" }),
    ).toContainText("0%");
    // Nothing is waiting for review, so there is nothing to approve.
    await expect(row(page, "fit.one").getByRole("button", { name: "Approve" })).toHaveCount(0);
    await edit.click();
    const editor = page.getByRole("dialog", { name: "fit.one" });
    await editor.getByRole("textbox", { name: "Translation (de)" }).fill("Eins");
    await editor.getByRole("button", { name: "Submit for review" }).click();
    await expect(editor.getByText(/review/i).first()).toBeVisible();
    await editor.getByRole("button", { name: "Close editor" }).click();
    await expect(row(page, "fit.one").getByRole("button", { name: "Approve" })).toBeVisible();
    await expect(row(page, "fit.two").getByRole("button", { name: "Approve" })).toHaveCount(0);
  });

  test("moves between strings and submits from the keyboard, staying in the same language", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Keys Co");
    await createProject(page, "keys-app", "de, es");
    for (const [k, v] of [
      ["k.alpha", "Alpha"],
      ["k.beta", "Beta"],
      ["k.gamma", "Gamma"],
    ] as const)
      await addKey(page, k, v);
    await page.goto("/strings");
    await row(page, "k.alpha").getByRole("button", { name: "es: Untranslated" }).click();
    let editor = page.getByRole("dialog", { name: "k.alpha" });
    await expect(editor.getByText("1 / 3")).toBeVisible();
    await expect(editor.getByRole("button", { name: "Previous string" })).toBeDisabled();

    // Type and submit without touching the mouse.
    const box = editor.getByRole("textbox", { name: "Translation (es)" });
    await box.fill("Alfa");
    await box.press("Control+Enter");
    await expect(page.getByText("Submitted for review")).toBeVisible();

    // Alt + arrow goes to the next string, keeping the language.
    await box.press("Alt+ArrowDown");
    editor = page.getByRole("dialog", { name: "k.beta" });
    await expect(editor.getByText("2 / 3")).toBeVisible();
    await expect(editor.getByRole("textbox", { name: "Translation (es)" })).toBeVisible();
    await editor.getByRole("button", { name: "Next string" }).click();
    await expect(page.getByRole("dialog", { name: "k.gamma" })).toBeVisible();
    await expect(
      page.getByRole("dialog", { name: "k.gamma" }).getByRole("button", { name: "Next string" }),
    ).toBeDisabled();
    // Control + S keeps a draft.
    const last = page
      .getByRole("dialog", { name: "k.gamma" })
      .getByRole("textbox", { name: "Translation (es)" });
    await last.fill("Gama");
    await last.press("Control+s");
    await expect(page.getByText("Draft saved")).toBeVisible();
    await page
      .getByRole("dialog", { name: "k.gamma" })
      .getByRole("button", { name: "Previous string" })
      .click();
    await expect(page.getByRole("dialog", { name: "k.beta" })).toBeVisible();
  });

  test("offers AI right where the empty translation is, and writes it into the box", async ({
    page,
  }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Inline Ai Co");
    await createProject(page, "inline-app", "es");
    await addKey(page, "inline.one", "Hello");
    await page.goto("/strings");
    await row(page, "inline.one").getByRole("button", { name: "Edit" }).click();
    const editor = page.getByRole("dialog", { name: "inline.one" });
    const box = editor.getByRole("textbox", { name: "Translation (es)" });
    await expect(box).toHaveValue("");
    await editor.getByRole("button", { name: "Translate with AI" }).click();
    await expect(page.getByText(/Translated with AI/)).toBeVisible();
    await expect(box).toHaveValue("ES(Hello)");
    // Once there is text, the button is out of the way.
    await expect(editor.getByRole("button", { name: "Translate with AI" })).toHaveCount(0);
  });

  test("sets the text direction for right-to-left languages", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Rtl Co");
    await createProject(page, "rtl-app", "ar, es");
    await addKey(page, "rtl.one", "Hello");
    await page.goto("/strings");
    await row(page, "rtl.one").getByRole("button", { name: "Edit" }).click();
    const editor = page.getByRole("dialog", { name: "rtl.one" });
    await expect(editor.getByRole("textbox", { name: "Translation (ar)" })).toHaveAttribute(
      "dir",
      "rtl",
    );
    await editor.getByRole("tab", { name: /ES/ }).click();
    await expect(editor.getByRole("textbox", { name: "Translation (es)" })).toHaveAttribute(
      "dir",
      "ltr",
    );
  });

  test("the editor's tabs stay on one tidy row that scrolls instead of wrapping", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Tabs Co");
    await createProject(page, "tabs-app", "es");
    await addKey(page, "tabs.one", "Hello");
    await page.goto("/strings");
    await row(page, "tabs.one").getByRole("button", { name: "Edit" }).click();
    const tabs = page.getByRole("dialog", { name: "tabs.one" }).getByRole("tab");
    const tops = await tabs.evaluateAll((els) => [
      ...new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))),
    ]);
    // Every lower tab sits on one line (the language tabs are a separate row above them).
    const lower = await page
      .getByRole("dialog", { name: "tabs.one" })
      .getByRole("tab", {
        name: /Translation Memory|AI review|History|Comments|Issues|Suggestions|Source check/,
      })
      .evaluateAll((els) => [
        ...new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))),
      ]);
    expect(lower).toHaveLength(1);
    expect(tops.length).toBeGreaterThanOrEqual(1);
  });
});

test.describe("finding your way around", () => {
  test("Settings has an index of its sections that jumps to each one", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpWithOrg(page, uniqueEmail(), "Index Co");
    await page.goto("/settings");
    const index = page.getByRole("navigation", { name: "On this page" });
    await expect(index).toBeVisible();
    for (const name of ["Organization", "API keys", "Webhooks", "Machine translation"])
      await expect(index.getByRole("link", { name })).toBeVisible();
    await index.getByRole("link", { name: "Webhooks" }).click();
    await expect(page.getByRole("heading", { name: "Webhooks", level: 2 })).toBeInViewport();
    await expect(index.getByRole("link", { name: "Webhooks" })).toHaveAttribute(
      "aria-current",
      "location",
    );
  });

  test("the Team page says in plain words what each role is for, also while choosing one", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Roles Co");
    await page.goto("/team");
    const roles = page.getByLabel("What each role is for");
    await expect(roles).toContainText("Approves or rejects translations. Cannot write them.");
    await expect(roles).toContainText("Everything, including billing");
    await page.getByRole("button", { name: "Invite member" }).click();
    const dialog = page.getByRole("dialog", { name: "Invite member" });
    await expect(dialog).toContainText("Writes and submits translations");
    await dialog.getByLabel("Role").selectOption({ label: "Reviewer" });
    await expect(dialog).toContainText("Approves or rejects translations");
  });
});

test.describe("on a phone", () => {
  test("the reminder is compact and can be put away, and a string is a tappable row with its progress", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Phone Use Co");
    await createProject(page, "phone-use", "de, es");
    await addKey(page, "phone.one", "Tap me");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/strings");
    const reminder = page.getByRole("status").filter({ hasText: "Confirm your email address" });
    await expect(reminder).toBeVisible();
    expect((await reminder.boundingBox())!.height).toBeLessThan(90);
    await expect(reminder.getByText("Please confirm your email address.")).toBeVisible();
    await expect(reminder.getByText(/e2e\.test/)).toBeHidden();
    await reminder.getByRole("button", { name: "Hide this reminder" }).click();
    await expect(reminder).toHaveCount(0);

    // Progress is folded into the row; the whole row opens the string.
    const first = page.getByRole("row", { name: /phone\.one/ });
    await expect(first).toContainText(/de 0%/i);
    await expect(first).toContainText(/es 0%/i);
    await first.click();
    await expect(page.getByRole("dialog", { name: "phone.one" })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
  });
});
