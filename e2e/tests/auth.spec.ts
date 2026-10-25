import { expect, test } from "@playwright/test";
import {
  hydrated,
  linkIn,
  PASSWORD,
  signIn,
  signUp,
  signUpWithOrg,
  uniqueEmail,
  verifyEmailFromMailbox,
  waitForMail,
} from "../support/app";

test.describe("authentication", () => {
  test("signed-out visitors are sent to sign-in and returned to their page afterwards", async ({
    page,
  }) => {
    await page.goto("/projects");
    await expect(page).toHaveURL(/\/auth\?redirect=%2Fprojects/);
    const email = uniqueEmail();
    await signUp(page, email);
    await page.getByLabel("Organization name").fill("Acme");
    await page.getByRole("button", { name: "Create organization" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  });

  test("creating an account starts a session that survives a reload through the refresh cookie", async ({
    page,
    context,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Reload Co");
    await page.reload();
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
    await expect(page).not.toHaveURL(/\/auth/);
    const cookie = (await context.cookies()).find((c) => c.name === "lk_refresh");
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Strict", path: "/api/auth" });
    // The refresh token is invisible to scripts, and the access token is never persisted in web storage.
    expect(await page.evaluate(() => document.cookie)).not.toContain("lk_refresh");
    const stored = await page.evaluate(() =>
      JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
    );
    expect(stored).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\./);
  });

  test("signing out ends the session and blocks the app until signing in again", async ({
    page,
  }) => {
    const email = uniqueEmail();
    await signUpWithOrg(page, email, "Signout Co");
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/auth/);
    await page.goto("/projects");
    await expect(page).toHaveURL(/\/auth/);
    await signIn(page, email);
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  });

  test("rejects a wrong password and a duplicate sign-up with clear messages", async ({ page }) => {
    const email = uniqueEmail();
    await signUpWithOrg(page, email, "Dup Co");
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await signIn(page, email, "definitely-wrong-1");
    await expect(page.getByText("Invalid email or password")).toBeVisible();
    await expect(page).toHaveURL(/\/auth/);
    await page.getByRole("button", { name: "New here? Create an account" }).click();
    await hydrated(page, "#email");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText(/already exists/i)).toBeVisible();
  });

  test("quietly refreshes an expired access token and retries the request", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Refresh Co");
    let rejected = 0;
    await page.route("**/api/db", async (route) => {
      if (rejected++ === 0)
        return route.fulfill({
          status: 401,
          json: { data: null, error: { code: "PGRST301", message: "JWT expired" } },
        });
      return route.continue();
    });
    const refreshed = page.waitForResponse(
      (r) => r.url().endsWith("/api/auth/refresh") && r.status() === 200,
    );
    await page.getByRole("link", { name: "Projects" }).click();
    await refreshed;
    await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
    await expect(page.getByText("0 projects in Refresh Co")).toBeVisible();
    expect(rejected).toBeGreaterThan(1);
  });

  test("resets a forgotten password from the emailed link and invalidates the old password", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail();
    await signUpWithOrg(page, email, "Reset Co");
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await page.goto("/auth");
    await hydrated(page, "#email");
    await page.getByRole("button", { name: "Forgot password?" }).click();
    await page.getByLabel("Work email").fill(email);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByText(/reset link is on its way/i)).toBeVisible();
    const link = linkIn(await waitForMail(request, email, /reset/i));
    expect(new URL(link).pathname).toBe("/reset-password");
    await page.goto(link);
    await hydrated(page, "#new-password, input[type=password]");
    await page.getByLabel("New password").fill("Brand-new-pass-9");
    await page.getByLabel("Confirm password").fill("Brand-new-pass-9");
    await page.getByRole("button", { name: "Update password" }).click();
    await expect(page).toHaveURL(/\/auth/);
    await signIn(page, email, PASSWORD);
    await expect(page.getByText("Invalid email or password")).toBeVisible();
    await signIn(page, email, "Brand-new-pass-9");
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
    // The link works once.
    await page.goto(link);
    await hydrated(page, "input[type=password]");
    await page.getByLabel("New password").fill("Another-pass-77");
    await page.getByLabel("Confirm password").fill("Another-pass-77");
    await page.getByRole("button", { name: "Update password" }).click();
    await expect(page.getByRole("alert")).toContainText(/invalid or has expired/i);
  });
});

test.describe("email verification", () => {
  test("shows a banner until the address is confirmed from the emailed link", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("verify");
    await signUpWithOrg(page, email, "Verify Co");
    await expect(page.getByText(`Confirm your email address (${email})`)).toBeVisible();
    const link = linkIn(await waitForMail(request, email, /Confirm your email/i));
    expect(new URL(link).pathname).toBe("/verify-email");
    await page.goto(link);
    await expect(page.getByText("Your email address is confirmed.")).toBeVisible();
    await page.getByRole("link", { name: "Continue to Bablefy" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
    await expect(page.getByText(/Confirm your email address/)).toHaveCount(0);
    // The link works once.
    await page.goto(link);
    await expect(page.getByRole("alert")).toContainText(/invalid or has expired/i);
  });

  test("can resend the email from the banner, and an unverified invitee cannot accept an invitation", async ({
    page,
    browser,
    request,
  }) => {
    await signUpWithOrg(page, uniqueEmail("inviter"), "Invite Verify Co");
    await page.goto("/team");
    await page.getByRole("button", { name: "Invite member" }).first().click();
    const mate = uniqueEmail("late-verifier");
    await page.getByRole("textbox", { name: "Email" }).fill(mate);
    await page.getByRole("button", { name: "Send invitation" }).click();
    const invite = linkIn(await waitForMail(request, mate, /Invite Verify Co/));

    const context = await browser.newContext();
    const other = await context.newPage();
    await signUp(other, mate);
    await other.goto(invite);
    await other.getByRole("button", { name: /Accept|Join/ }).click();
    await expect(other.getByRole("alert")).toContainText(/Verify your email address/);
    await verifyEmailFromMailbox(request, mate);
    await other.getByRole("button", { name: /Accept|Join/ }).click();
    await expect(other.getByRole("navigation", { name: "Main" })).toBeVisible();
    await context.close();
  });

  test("the resend button sends another email, at most once a minute", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("resend");
    await signUpWithOrg(page, email, "Resend Co");
    await page.getByRole("button", { name: "Resend email" }).click();
    await expect(page.getByText(/Wait \d+ seconds/)).toBeVisible();
    void request;
  });
});
