import { expect, test } from "@playwright/test";
import {
  accessToken,
  addKey,
  createProject,
  makePlatformAdmin,
  signIn,
  signUpWithOrg,
  sql,
  uniqueEmail,
  waitForMail,
} from "../support/app";

test.describe("platform admin", () => {
  test("is invisible and closed to ordinary users", async ({ page, request }) => {
    const email = uniqueEmail();
    await signUpWithOrg(page, email, "Plain Co");
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByRole("menuitem", { name: "Platform admin" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
    await expect(page).not.toHaveURL(/\/admin/);
    const res = await request.get("/api/admin/overview", {
      headers: { authorization: `Bearer ${await accessToken(request, email)}` },
    });
    expect(res.status()).toBe(403);
    expect((await request.get("/api/admin/overview")).status()).toBe(401);
  });

  test("shows platform statistics, tenants and users to a platform admin", async ({
    page,
    browser,
  }) => {
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    const ownerEmail = uniqueEmail("tenant-owner");
    await signUpWithOrg(otherPage, ownerEmail, "Visible Tenant Inc");
    await createProject(otherPage, "visible-app", "es");
    await addKey(otherPage, "visible.key", "Hello");
    await other.close();

    const email = uniqueEmail("staff");
    await signUpWithOrg(page, email, "Staff Org");
    await makePlatformAdmin(email);
    await page.reload();
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Platform admin" }).click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
    await expect(
      page.locator("main").getByText("Organizations", { exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByText("Active users (7d)")).toBeVisible();
    await expect(page.getByRole("img", { name: "Weekly signups" })).toBeVisible();

    await page.getByRole("link", { name: "Tenants" }).click();
    await page.getByRole("textbox", { name: "Search tenants" }).fill("Visible Tenant");
    await page.getByRole("textbox", { name: "Search tenants" }).press("Enter");
    await expect(page.getByRole("link", { name: "Visible Tenant Inc" })).toBeVisible();
    await expect(page.getByText(ownerEmail)).toBeVisible();
    await page.getByRole("link", { name: "Visible Tenant Inc" }).click();
    await expect(page.getByRole("heading", { name: "Visible Tenant Inc" })).toBeVisible();
    await expect(page.getByText("visible-app")).toBeVisible();
    await expect(page.getByText("Created a project")).toBeVisible();

    await page.getByRole("link", { name: "Users" }).click();
    await page.getByRole("textbox", { name: "Search users" }).fill(ownerEmail);
    await page.getByRole("textbox", { name: "Search users" }).press("Enter");
    await expect(page.getByRole("link", { name: ownerEmail })).toBeVisible();
  });

  test("suspends a tenant (read-only for its members), changes its plan and restores it", async ({
    page,
    browser,
  }) => {
    const ownerContext = await browser.newContext();
    const owner = await ownerContext.newPage();
    const ownerEmail = uniqueEmail("susp-owner");
    await signUpWithOrg(owner, ownerEmail, "Suspendable Co");

    const email = uniqueEmail("staff");
    await signUpWithOrg(page, email, "Staff Org");
    await makePlatformAdmin(email);
    await page.goto("/admin/tenants?q=Suspendable");
    await page.getByRole("link", { name: "Suspendable Co" }).click();
    await expect(page.getByRole("heading", { name: "Suspendable Co" })).toBeVisible();

    await page.getByLabel("Plan", { exact: true }).selectOption("Growth");
    await page.getByRole("button", { name: "Save plan" }).click();
    await expect(page.getByText("Plan updated")).toBeVisible();
    await expect(page.getByRole("progressbar", { name: "Projects used" })).toBeVisible();

    await page.getByRole("button", { name: "Suspend", exact: true }).click();
    await page.getByRole("textbox", { name: /Reason/ }).fill("Unpaid invoice");
    await page.getByRole("button", { name: "Suspend organization" }).click();
    await expect(page.getByRole("alert")).toContainText("Unpaid invoice");

    // The tenant's members can still read, but nothing can be created.
    await owner.goto("/projects");
    await owner.getByRole("button", { name: "New project" }).click();
    await owner.getByRole("textbox", { name: "Name" }).fill("blocked-app");
    await owner.getByRole("combobox", { name: "Target locales" }).fill("es");
    await owner.getByRole("combobox", { name: "Target locales" }).press("Escape");
    await owner.getByRole("button", { name: "Create project" }).click();
    await expect(owner.getByRole("link", { name: /blocked-app/ })).toHaveCount(0);
    await owner.keyboard.press("Escape");

    await page.getByRole("button", { name: "Unsuspend" }).click();
    await expect(page.getByText("Organization unsuspended")).toBeVisible();
    await createProject(owner, "allowed-app", "es");
    await ownerContext.close();

    await page.goto("/admin/audit");
    await expect(page.getByText("org.suspended").first()).toBeVisible();
    await expect(page.getByText("org.plan_changed").first()).toBeVisible();
  });

  test("disables and re-enables an account, and signs it out", async ({ page, browser }) => {
    const targetContext = await browser.newContext();
    const target = await targetContext.newPage();
    const targetEmail = uniqueEmail("troublemaker");
    await signUpWithOrg(target, targetEmail, "Target Co");

    const email = uniqueEmail("staff");
    await signUpWithOrg(page, email, "Staff Org");
    await makePlatformAdmin(email);
    await page.goto(`/admin/users?q=${encodeURIComponent(targetEmail)}`);
    await page.getByRole("link", { name: targetEmail }).click();
    await page.getByRole("button", { name: "Disable account" }).click();
    await page.getByRole("textbox", { name: /Reason/ }).fill("Abuse report");
    await page.getByRole("button", { name: "Disable account" }).last().click();
    await expect(page.getByRole("alert")).toContainText("Abuse report");

    // Their existing session ends and they cannot sign back in.
    await target.reload();
    await expect(target).toHaveURL(/\/auth/);
    await signIn(target, targetEmail);
    await expect(target.getByText(/disabled/i)).toBeVisible();

    await page.getByRole("button", { name: "Enable account" }).click();
    await expect(page.getByText("Account enabled")).toBeVisible();
    await signIn(target, targetEmail);
    await expect(target.getByRole("heading", { name: "Dashboard" })).toBeVisible();
    await targetContext.close();
  });

  test("finds stalled organizations, emails the owner and records the reminder", async ({
    page,
    browser,
    request,
  }) => {
    const ownerContext = await browser.newContext();
    const owner = await ownerContext.newPage();
    const ownerEmail = uniqueEmail("stalled-owner");
    await signUpWithOrg(owner, ownerEmail, "Stalled Onboarding Co");
    await ownerContext.close();
    await sql(
      "update public.organizations set created_at = now() - interval '6 days' where name = 'Stalled Onboarding Co'",
    );

    const email = uniqueEmail("staff");
    await signUpWithOrg(page, email, "Staff Org");
    await makePlatformAdmin(email);
    await page.goto("/admin/onboarding");
    await expect(page.getByRole("progressbar", { name: "Created an organization" })).toBeVisible();
    await page.getByRole("button", { name: "Email Stalled Onboarding Co" }).click();
    await expect(page.getByText(`Email sent to ${ownerEmail}`)).toBeVisible();
    const mail = await waitForMail(request, ownerEmail, /Get started/i);
    expect(mail.text).toContain("Stalled Onboarding Co");
  });

  test("lists failed work and lets an admin retry it", async ({ page, browser }) => {
    const ownerContext = await browser.newContext();
    const owner = await ownerContext.newPage();
    await signUpWithOrg(owner, uniqueEmail("jobs-owner"), "Failing Jobs Co");
    await ownerContext.close();
    const org = (
      await sql<{ id: string }>(
        "select id from public.organizations where name = 'Failing Jobs Co'",
      )
    )[0]!.id;
    const job = (
      await sql<{ id: string }>(
        "insert into public.jobs(org_id, kind, status, error, finished_at) values ($1, 'repo_sync', 'failed', 'remote rejected the push', now()) returning id",
        [org],
      )
    )[0]!.id;

    const email = uniqueEmail("staff");
    await signUpWithOrg(page, email, "Staff Org");
    await makePlatformAdmin(email);
    await page.goto("/admin/issues");
    await expect(page.getByText("remote rejected the push")).toBeVisible();
    await page.getByRole("button", { name: "Retry repo_sync job for Failing Jobs Co" }).click();
    await expect(page.getByText("Job queued again")).toBeVisible();
    await expect
      .poll(
        async () =>
          (await sql<{ status: string }>("select status from public.jobs where id = $1", [job]))[0]!
            .status,
      )
      .toBe("queued");
    await expect(page.getByText("remote rejected the push")).toHaveCount(0);
  });

  test("edits plan limits that apply to tenants immediately", async ({ page }) => {
    const email = uniqueEmail("staff");
    await signUpWithOrg(page, email, "Staff Org");
    await makePlatformAdmin(email);
    await page.goto("/admin/plans");
    const credits = page.getByRole("spinbutton", { name: "Enterprise MT credits" });
    await expect(credits).toBeVisible();
    const before = await credits.inputValue();
    await credits.fill("1234567");
    await page.getByRole("button", { name: "Save Enterprise" }).click();
    await expect(page.getByText("Enterprise limits saved")).toBeVisible();
    await expect
      .poll(
        async () =>
          (
            await sql<{ mt_credits: number }>(
              "select mt_credits from public.plan_limits where plan = 'Enterprise'",
            )
          )[0]!.mt_credits,
      )
      .toBe(1234567);
    await page.getByRole("spinbutton", { name: "Enterprise MT credits" }).fill(before);
    await page.getByRole("button", { name: "Save Enterprise" }).click();
    await expect(page.getByText("Enterprise limits saved").first()).toBeVisible();
  });
});
