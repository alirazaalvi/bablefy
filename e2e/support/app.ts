import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const MAIL_URL = `http://127.0.0.1:${process.env["E2E_MAIL_PORT"] ?? 5198}/emails`;
export const PASSWORD = "E2e-password-123";

let counter = 0;
/** A unique, valid email per call so tests never collide on the shared database. */
export const uniqueEmail = (label = "user") =>
  `${label}-${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}@e2e.test`;

export interface Mail {
  to: string[];
  subject: string;
  html: string;
  text: string;
}

export async function mailsFor(request: APIRequestContext, to: string): Promise<Mail[]> {
  const all = (await (await request.get(MAIL_URL)).json()) as Mail[];
  return all.filter((m) => m.to.includes(to));
}

/** Polls the test mailbox until a message for `to` matches. */
export async function waitForMail(
  request: APIRequestContext,
  to: string,
  subject: RegExp,
): Promise<Mail> {
  let found: Mail | undefined;
  await expect
    .poll(
      async () => (found = (await mailsFor(request, to)).find((m) => subject.test(m.subject))),
      { timeout: 15_000 },
    )
    .toBeTruthy();
  return found!;
}

export const linkIn = (mail: Mail): string => /https?:\/\/[^\s"'<>]+/.exec(mail.text)![0]!;

/** Resolves once React has attached its handlers to the element (before that, a click submits the form natively). */
export async function hydrated(page: Page, selector: string) {
  await page.waitForFunction(
    (sel) => {
      const el = document.querySelector(sel);
      return !!el && Object.keys(el).some((k) => k.startsWith("__reactProps"));
    },
    selector,
    { timeout: 20_000 },
  );
}

async function fillCredentials(page: Page, email: string, password: string) {
  await hydrated(page, "#email");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(password);
}

export async function signUp(page: Page, email: string, password = PASSWORD) {
  await page.goto("/auth?mode=up");
  await expect(page.getByRole("heading", { name: "Create account" })).toBeVisible();
  await fillCredentials(page, email, password);
  await page.getByRole("button", { name: "Create account" }).click();
  // Wait for the account to exist and the session to start (a new account has no organization yet).
  await expect(page.getByLabel("Organization name")).toBeVisible();
}

export async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto("/auth");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await fillCredentials(page, email, password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** Creates an account and its first organization, ending on the dashboard. */
export async function signUpWithOrg(page: Page, email: string, orgName = "Acme Corp") {
  await signUp(page, email);
  await page.getByLabel("Organization name").fill(orgName);
  await page.getByRole("button", { name: "Create organization" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
}

/**
 * Like signUpWithOrg, with the address already confirmed: the included AI credits need a verified owner. (The
 * verification journey itself is covered by auth.spec.)
 */
export async function signUpVerifiedWithOrg(page: Page, email: string, orgName = "Acme Corp") {
  await signUpWithOrg(page, email, orgName);
  await sql("update auth.users set email_confirmed_at = now() where lower(email) = lower($1)", [
    email,
  ]);
}

export async function createProject(page: Page, name: string, targets = "es, de", format?: string) {
  await page.goto("/projects");
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill(name);
  const field = page.getByRole("combobox", { name: "Target locales" });
  await field.fill(targets);
  await field.press("Escape"); // close the suggestion list so it does not cover the button below
  if (format)
    await page.getByRole("combobox", { name: "File format" }).selectOption({ label: format });
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("link", { name: new RegExp(name) })).toBeVisible();
}

/** Adds a key through the header's Add Key dialog (the dialog's project defaults to the first project). */
export async function addKey(page: Page, name: string, source: string) {
  await page.getByRole("button", { name: "Add Key" }).first().click();
  await page.getByRole("textbox", { name: "Key name" }).fill(name);
  await page.getByRole("textbox", { name: "Source text" }).fill(source);
  await page.getByRole("button", { name: "Create key" }).click();
  await expect(page.getByRole("dialog", { name: "Add key" })).toBeHidden();
}

/** Signs in through the API and returns an access token (for calling the REST API directly). */
export async function accessToken(
  request: APIRequestContext,
  email: string,
  password = PASSWORD,
): Promise<string> {
  const res = await request.post("/api/auth/signin", {
    headers: { "x-lokalize-client": "1" },
    data: { email, password },
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).access_token as string;
}

/** Direct database access for arranging state the UI cannot (promoting an admin, ageing an organization, failing a job). */
export async function sql<T = Record<string, unknown>>(
  query: string,
  params: unknown[] = [],
): Promise<T[]> {
  const { readFileSync } = await import("node:fs");
  const { databaseUrl } = JSON.parse(
    readFileSync(new URL("../.runtime.json", import.meta.url), "utf8"),
  ) as { databaseUrl: string };
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return (await client.query(query, params)).rows as T[];
  } finally {
    await client.end();
  }
}

export async function makePlatformAdmin(email: string) {
  await sql(
    "insert into public.platform_admins(user_id) select id from auth.users where lower(email) = lower($1) on conflict do nothing",
    [email],
  );
}

/** Confirms an account's email address the way a person would: from the verification link in the mailbox. */
export async function verifyEmailFromMailbox(request: APIRequestContext, email: string) {
  const mail = await waitForMail(request, email, /Confirm your email/i);
  const token = new URL(linkIn(mail)).searchParams.get("token")!;
  const res = await request.post("/api/auth/verify", {
    headers: { "x-lokalize-client": "1" },
    data: { token },
  });
  expect(res.ok()).toBeTruthy();
}
