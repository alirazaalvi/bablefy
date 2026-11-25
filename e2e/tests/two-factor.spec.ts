import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { PASSWORD, signIn, signUpWithOrg, uniqueEmail } from "../support/app";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function totp(secret: string, step: number): string {
  let bits = "";
  for (const c of secret.replace(/=+$/, ""))
    bits += ALPHABET.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(step / 2 ** 32), 0);
  msg.writeUInt32BE(step >>> 0, 4);
  const h = createHmac("sha1", key).update(msg).digest();
  const o = h[h.length - 1]! & 15;
  const n = ((h[o]! & 127) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, "0");
}
const step = () => Math.floor(Date.now() / 1000 / 30);

test.describe("two-factor authentication", () => {
  test("enrols, then requires a code at sign-in, accepts a recovery code once, and can be turned off", async ({
    page,
  }) => {
    const email = uniqueEmail();
    await signUpWithOrg(page, email, "Mfa Co");
    await page.goto("/settings");
    await page.getByRole("button", { name: "Set up" }).click();
    const confirm = page.getByRole("dialog", { name: "Confirm your password" });
    await confirm.getByLabel("Password").fill(PASSWORD);
    await confirm.getByRole("button", { name: "Continue" }).click();
    const setup = page.getByRole("dialog", { name: "Set up two-factor authentication" });
    const secret = await setup.getByLabel("Setup key").inputValue();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    await setup.getByLabel("6-digit code").fill("000000");
    await setup.getByRole("button", { name: "Turn on" }).click();
    await expect(setup.getByRole("alert")).toContainText("not valid");
    await setup.getByLabel("6-digit code").fill(totp(secret, step()));
    await setup.getByRole("button", { name: "Turn on" }).click();

    const saved = page.getByRole("dialog", { name: "Save your recovery codes" });
    const codes = (await saved.getByLabel("Recovery codes").innerText()).trim().split("\n");
    expect(codes).toHaveLength(10);
    await saved.getByRole("button", { name: "I have saved them" }).click();
    await expect(page.getByText("10 recovery codes left")).toBeVisible();

    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await signIn(page, email);
    await expect(page.getByLabel("Authentication code")).toBeVisible();
    await expect(page).toHaveURL(/\/auth/);
    await page.getByLabel("Authentication code").fill("111111");
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByText("That code is not valid.")).toBeVisible();
    // The enrolment code used the current step; the next step is still inside the accepted window.
    await page.getByLabel("Authentication code").fill(totp(secret, step() + 1));
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await signIn(page, email);
    await page.getByLabel("Authentication code").fill(codes[0]!);
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

    await page.goto("/settings");
    await expect(page.getByText("9 recovery codes left")).toBeVisible();
    await page.getByRole("button", { name: "Turn off" }).click();
    const off = page.getByRole("dialog", { name: "Turn off two-factor authentication" });
    await off.getByLabel("Password").fill(PASSWORD);
    await off.getByLabel("Code").fill(codes[1]!);
    await off.getByRole("button", { name: "Turn off" }).click();
    await expect(page.getByText("Two-factor authentication is off")).toBeVisible();
    await expect(page.getByText("Not set up")).toBeVisible();
  });
});
