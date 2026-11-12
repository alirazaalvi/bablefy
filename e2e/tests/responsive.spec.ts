import { expect, test } from "@playwright/test";
import { addKey, createProject, signUpWithOrg, uniqueEmail } from "../support/app";

// At phone width no screen may scroll sideways: that is where layouts quietly break.
const PAGES = [
  "/",
  "/projects",
  "/strings",
  "/review",
  "/assistant",
  "/settings",
  "/activity",
  "/tasks",
  "/team",
  "/glossaries",
  "/workflows",
  "/reports",
];

test("no screen scrolls sideways at phone width", async ({ page }) => {
  await signUpWithOrg(page, uniqueEmail(), "Phone Co");
  await createProject(page, "phone-app", "es, de");
  await addKey(
    page,
    "phone.one",
    "A fairly long source string that has to wrap on a narrow screen",
  );
  await page.setViewportSize({ width: 375, height: 812 });
  const overflowing: string[] = [];
  const check = async (path: string) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    if (wide > 1) overflowing.push(`${path} (+${wide}px)`);
  };
  for (const path of PAGES) await check(path);
  await page.goto("/projects");
  await page.getByRole("link", { name: /phone-app/ }).click();
  await expect(page.getByRole("heading", { name: "phone-app", level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const project = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (project > 1) overflowing.push(`project page (+${project}px)`);
  expect(overflowing).toEqual([]);
});
