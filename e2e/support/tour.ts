import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, type Page } from "@playwright/test";

const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

export interface ScreenReport {
  path: string;
  problems: string[];
}

/**
 * Watches a page for the things a person would call "broken" without any specific assertion: script errors, server
 * errors, console errors. A signed-out visit legitimately gets a 401 from the session check, so that one is ignored.
 */
export function watch(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`script error: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    // Bad tokens, unknown addresses and signed-out session checks answer 4xx on purpose; real faults are 5xx.
    if (/Failed to load resource: the server responded with a status of 4\d\d/.test(t)) return;
    problems.push(`console error: ${t.slice(0, 200)}`);
  });
  page.on("response", (r) => {
    const u = new URL(r.url());
    if (u.origin !== new URL(page.url() === "about:blank" ? r.url() : page.url()).origin) return;
    if (r.status() >= 500) problems.push(`HTTP ${r.status()} ${u.pathname}`);
  });
  return {
    take() {
      return problems.splice(0);
    },
  };
}

/** Serious and critical accessibility violations on the page as it is now (WCAG 2 A and AA). */
export async function accessibilityProblems(page: Page): Promise<string[]> {
  await page.evaluate(AXE);
  return page.evaluate(async () => {
    type Node = { target: string[] };
    type Violation = { id: string; impact: string | null; nodes: Node[] };
    const r = await (
      window as unknown as {
        axe: {
          run: (c: Document, o: unknown) => Promise<{ violations: Violation[] }>;
        };
      }
    ).axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] } });
    return r.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.id} (${v.nodes.length}): ${v.nodes[0]!.target.join(" ")}`);
  });
}

/** Opens a screen, waits for it to settle, and returns everything wrong with it. */
export async function inspectScreen(
  page: Page,
  w: ReturnType<typeof watch>,
  path: string,
  heading: string | RegExp,
): Promise<ScreenReport> {
  w.take();
  await page.goto(path);
  await expect(
    page.getByRole("heading", { level: 1, name: heading }).first(),
    `${path} shows its heading`,
  ).toBeVisible();
  await page.waitForLoadState("networkidle");
  const problems = [...w.take(), ...(await accessibilityProblems(page))];
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (wide > 1) problems.push(`scrolls sideways by ${wide}px`);
  return { path, problems };
}
