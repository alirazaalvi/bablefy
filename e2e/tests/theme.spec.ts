import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test, type Page } from "@playwright/test";
import { addKey, createProject, signUpWithOrg, uniqueEmail } from "../support/app";

const isDark = (page: Page) =>
  page.evaluate(() => document.documentElement.classList.contains("dark"));
const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

async function contrastProblems(page: Page) {
  await page.evaluate(AXE);
  return page.evaluate(async () => {
    const r = await (
      window as unknown as {
        axe: {
          run: (
            c: Document,
            o: unknown,
          ) => Promise<{
            violations: {
              nodes: {
                target: string[];
                any: { data: { fgColor: string; bgColor: string; contrastRatio: number } }[];
              }[];
            }[];
          }>;
        };
      }
    ).axe.run(document, {
      runOnly: ["color-contrast"],
    });
    return r.violations.flatMap((v) =>
      v.nodes
        .slice(0, 4)
        .map(
          (n) =>
            `${n.target.join(" ")} ${n.any[0]?.data.fgColor} on ${n.any[0]?.data.bgColor} (${n.any[0]?.data.contrastRatio})`,
        ),
    );
  });
}

test.describe("theme", () => {
  test("switches between light, dark and system, and remembers the choice", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await signUpWithOrg(page, uniqueEmail(), "Theme Co");
    expect(await isDark(page)).toBe(false);

    await page.getByRole("button", { name: "Theme", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Dark" }).click();
    expect(await isDark(page)).toBe(true);
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).not.toBe("rgb(247, 248, 249)");

    await page.reload();
    expect(await isDark(page)).toBe(true);
    await page.getByRole("button", { name: "Theme", exact: true }).click();
    await expect(page.getByRole("menuitemradio", { name: "Dark" })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    await page.getByRole("menuitemradio", { name: "Light" }).click();
    expect(await isDark(page)).toBe(false);

    // "System" follows the device, live.
    await page.getByRole("button", { name: "Theme", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "System" }).click();
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => isDark(page)).toBe(true);
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(() => isDark(page)).toBe(false);
  });

  test("a saved dark choice is applied before the app loads, so there is no flash of the light theme", async ({
    page,
  }) => {
    await page.addInitScript(() => window.localStorage.setItem("bablefy-theme", "dark"));
    await page.goto("/auth", { waitUntil: "commit" });
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"), null, {
      timeout: 5000,
    });
    await page.goto("/auth", { waitUntil: "domcontentloaded" });
    expect(await isDark(page)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe("dark");
  });

  test("text keeps readable contrast in both themes", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Contrast Co");
    await createProject(page, "contrast-app", "es");
    await addKey(page, "contrast.one", "Hello");
    const pages = ["/", "/projects", "/strings", "/review", "/settings", "/team", "/activity"];
    const found: Record<string, string[]> = {};
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((t) => window.localStorage.setItem("bablefy-theme", t), theme);
      for (const path of pages) {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        expect(await isDark(page)).toBe(theme === "dark");
        const bad = await contrastProblems(page);
        if (bad.length) found[`${theme} ${path}`] = bad;
      }
    }
    expect(found).toEqual({});
  });
});
