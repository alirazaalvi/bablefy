import { expect, test } from "@playwright/test";
import {
  linkIn,
  signUp,
  signUpWithOrg,
  uniqueEmail,
  verifyEmailFromMailbox,
  waitForMail,
} from "../support/app";

test.describe("team", () => {
  test("invites a teammate by email who joins with the invited role", async ({
    page,
    browser,
    request,
  }) => {
    const ownerEmail = uniqueEmail("owner");
    await signUpWithOrg(page, ownerEmail, "Team Co");
    await page.goto("/team");
    await page.getByRole("button", { name: "Invite member" }).first().click();
    const mate = uniqueEmail("mate");
    await page.getByRole("textbox", { name: "Email" }).fill(mate);
    await page.getByRole("combobox", { name: "Role" }).selectOption("Translator");
    await page.getByRole("button", { name: "Send invitation" }).click();
    // With an email provider configured the link is mailed, so the dialog closes instead of showing it.
    await expect(page.getByRole("dialog", { name: "Invite member" })).toBeHidden();
    await expect(page.getByRole("heading", { name: "Pending invitations" })).toBeVisible();
    await expect(page.getByText(mate, { exact: true })).toBeVisible();

    const link = linkIn(await waitForMail(request, mate, /Team Co/));
    expect(new URL(link).pathname).toMatch(/accept-invite/);

    const context = await browser.newContext();
    const other = await context.newPage();
    // New people create an account with the invited address, then open the link and accept.
    await signUp(other, mate);
    await verifyEmailFromMailbox(request, mate);
    await other.goto(link);
    await expect(other.getByText(/Team Co/).first()).toBeVisible();
    await other.getByRole("button", { name: /Accept|Join/ }).click();
    await expect(other.getByRole("navigation", { name: "Main" })).toBeVisible();
    await expect(other.getByRole("button", { name: /Team Co.*translator/ })).toBeVisible();
    // Translators do not see the admin area.
    await expect(other.getByRole("link", { name: "Settings" })).toHaveCount(0);
    await other.goto("/settings");
    await expect(other.getByText("You don't have access to this page")).toBeVisible();
    await context.close();

    await page.reload();
    await expect(page.getByRole("row", { name: new RegExp(mate) })).toContainText("Translator");
  });

  test("an owner can change a member's role and remove them", async ({
    page,
    browser,
    request,
  }) => {
    await signUpWithOrg(page, uniqueEmail("owner"), "Roles Co");
    await page.goto("/team");
    await page.getByRole("button", { name: "Invite member" }).first().click();
    const mate = uniqueEmail("viewer");
    await page.getByRole("textbox", { name: "Email" }).fill(mate);
    await page.getByRole("combobox", { name: "Role" }).selectOption("Viewer");
    await page.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByRole("dialog", { name: "Invite member" })).toBeHidden();
    const link = linkIn(await waitForMail(request, mate, /Roles Co/));

    const context = await browser.newContext();
    const other = await context.newPage();
    await signUp(other, mate);
    await verifyEmailFromMailbox(request, mate);
    await other.goto(link);
    await other.getByRole("button", { name: /Accept|Join/ }).click();
    await expect(other.getByRole("navigation", { name: "Main" })).toBeVisible();
    await context.close();

    await page.reload();
    const memberRow = page.getByRole("row", { name: new RegExp(mate) });
    await expect(memberRow).toContainText("Viewer");
    await memberRow.getByRole("combobox").selectOption("Reviewer");
    await expect(page.getByText(/role (updated|changed)/i)).toBeVisible();
    await page.reload();
    await expect(page.getByRole("row", { name: new RegExp(mate) })).toContainText("Reviewer");
    await page.getByRole("button", { name: `Remove ${mate}` }).click();
    await page
      .getByRole("dialog", { name: `Remove ${mate}?` })
      .getByRole("button", { name: "Remove member" })
      .click();
    await expect(page.getByRole("row", { name: new RegExp(mate) })).toHaveCount(0);
  });
});
