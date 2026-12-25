import type { ElementHandle, Page } from "@playwright/test";
import type { AgentAction, Observation } from "@/server/persona-runner/agent";
import { redact } from "@/server/persona-runner/report";
import { verifyTarget, type Identity, type Target } from "@/server/persona-runner/target";

type Control = { handle: ElementHandle; role: string; tag: string; name: string };

/** Observes only the verified persona's page and acts on handles from its latest observation. */
export function browserSession(
  page: Page,
  target: Target,
  identity: () => Promise<Identity>,
  secrets: string[],
) {
  const controls = new Map<number, Control>();
  const checkTarget = async () => {
    if (new URL(page.url()).origin !== target.origin || !verifyTarget(target, await identity()))
      throw new Error("Target verification failed");
  };

  const observe = async (): Promise<Observation> => {
    await checkTarget();
    let loading = false;
    try {
      await page.waitForLoadState("networkidle", { timeout: 5000 });
    } catch {
      loading = true;
    }
    await checkTarget();
    await Promise.all(
      [...controls.values()].map(({ handle }) => handle.dispose().catch(() => undefined)),
    );
    controls.clear();
    // Snapshot handles together. A closing dialog can remove indexed locators between visibility checks and lookup.
    const candidates = await page
      .locator(
        'button, a[href], input:not([type="hidden"]), textarea, select, [role="button"], [role="link"], [role="textbox"], [role="combobox"]',
      )
      .elementHandles();
    const visible: Observation["controls"] = [];
    for (const handle of candidates) {
      if (visible.length >= 100 || !(await handle.isVisible()) || !(await handle.isEnabled())) {
        await handle.dispose();
        continue;
      }
      const details = await handle.evaluate((element) => {
        const el = element as HTMLElement;
        const tag = el.tagName.toLowerCase();
        const input = el as HTMLInputElement;
        const type = (input.type ?? "").toLowerCase();
        if (
          type === "password" ||
          type === "file" ||
          ["current-password", "new-password", "one-time-code"].includes(input.autocomplete)
        )
          return null;
        if (tag === "a") {
          const link = el as HTMLAnchorElement;
          if (link.origin !== location.origin || link.target === "_blank") return null;
        }
        const labels =
          "labels" in input
            ? Array.from(input.labels ?? [])
                .map((label) => label.textContent?.trim() ?? "")
                .join(" ")
            : "";
        const name =
          el.getAttribute("aria-label") ||
          labels ||
          el.getAttribute("placeholder") ||
          el.getAttribute("title") ||
          el.textContent?.trim() ||
          (type === "submit" ? input.value : "");
        if (!name) return null;
        const role =
          el.getAttribute("role") ||
          (tag === "a"
            ? "link"
            : tag === "button" || ["submit", "button"].includes(type)
              ? "button"
              : tag === "select"
                ? "combobox"
                : type === "checkbox"
                  ? "checkbox"
                  : "textbox");
        return { tag, role, name };
      });
      if (!details) {
        await handle.dispose();
        continue;
      }
      const id = visible.length;
      const name = redact(details.name, secrets).slice(0, 120);
      controls.set(id, { handle, role: details.role, tag: details.tag, name });
      visible.push({ id, role: details.role, name });
    }
    const text = redact(await page.locator("body").innerText({ timeout: 5000 }), secrets).slice(
      0,
      12000,
    );
    return {
      text: loading ? `[Page still has pending network requests]\n${text}` : text,
      controls: visible,
    };
  };

  const execute = async (action: AgentAction, signal?: AbortSignal) => {
    await checkTarget();
    if (action.type !== "click" && action.type !== "fill" && action.type !== "press")
      throw new Error("Not a browser action");
    const control = controls.get(action.target);
    if (!control || !(await control.handle.isVisible()) || !(await control.handle.isEnabled()))
      throw new Error("Control is no longer available");
    const abort = () => {
      void page.close().catch(() => undefined);
    };
    if (signal?.aborted) throw new Error("Session cancelled");
    signal?.addEventListener("abort", abort, { once: true });
    try {
      if (action.type === "click") await control.handle.click({ timeout: 5000 });
      else if (action.type === "press") await control.handle.press(action.key, { timeout: 5000 });
      else {
        if (!["textbox", "searchbox", "combobox"].includes(control.role))
          throw new Error("Control is not editable");
        if (secrets.some((secret) => secret && action.value.includes(secret)))
          throw new Error("Credentials cannot be entered by the agent");
        if (control.tag === "select")
          await control.handle.selectOption({ label: action.value }, { timeout: 5000 });
        else await control.handle.fill(action.value, { timeout: 5000 });
      }
    } finally {
      signal?.removeEventListener("abort", abort);
    }
  };
  return { observe, execute, verify: checkTarget };
}
