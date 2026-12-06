import { expect, test } from "@playwright/test";
import { PASSWORD, signUpWithOrg, uniqueEmail } from "../support/app";

test("sign-in does not offer unsupported SSO", async ({ page }) => {
  await page.goto("/auth");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in with SSO" })).toHaveCount(0);
});

test("no-mail installation explains recovery and provides a manual invitation link", async ({
  page,
  request,
}) => {
  test.skip(
    process.env["IDENTITY_NO_MAIL"] !== "1",
    "Requires an explicitly designated no-mail local instance",
  );
  await page.goto("/auth");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.getByLabel("Work email").fill("any@example.test");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("status")).toContainText("Password recovery is unavailable");
  await page.getByRole("button", { name: "Back to sign in" }).click();
  const email = uniqueEmail("identity");
  await signUpWithOrg(page, email, `Identity test ${Date.now()}`);
  await page.goto("/team");
  await page.getByRole("button", { name: "Invite member" }).click();
  const dialog = page.getByRole("dialog", { name: "Invite member" });
  await dialog.getByLabel("Email").fill(uniqueEmail("invitee"));
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await expect(dialog.getByText(/Email delivery is not configured/)).toBeVisible();
  await expect(dialog.getByLabel("Invitation link")).toHaveValue(/\/accept-invite\?token=/);
  const anonymous = await request.get("/api/auth/capabilities");
  expect(anonymous.status()).toBe(401);
  const login = await request.post("/api/auth/signin", {
    headers: { "x-lokalize-client": "1" },
    data: { email, password: PASSWORD },
  });
  expect(login.status()).toBe(200);
  const token = (await login.json()).access_token as string;
  const capabilities = await request.get("/api/auth/capabilities", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(capabilities.status()).toBe(200);
  expect(await capabilities.json()).toEqual({
    password: true,
    sso: false,
    oauth: false,
    emailDelivery: false,
  });
});

test("configured email failure gives the inviter a safe manual link", async ({ page }) => {
  test.skip(
    process.env["IDENTITY_MAIL_FAILURE"] !== "1",
    "Requires a disposable failing-mail fixture",
  );
  await signUpWithOrg(page, uniqueEmail("identity-fail"), `Identity delivery ${Date.now()}`);
  await page.goto("/team");
  await page.getByRole("button", { name: "Invite member" }).click();
  const dialog = page.getByRole("dialog", { name: "Invite member" });
  await dialog.getByLabel("Email").fill(uniqueEmail("invitee"));
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await expect(dialog.getByText(/Email delivery failed/)).toBeVisible();
  await expect(dialog.getByLabel("Invitation link")).toHaveValue(/\/accept-invite\?token=/);
  await expect(dialog).not.toContainText("test-provider-secret");
});
