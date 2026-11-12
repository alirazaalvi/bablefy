import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyTheme,
  isPreference,
  readPreference,
  resolveTheme,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  ThemeProvider,
  useTheme,
} from "@/lib/theme";
import { ThemeSwitcher } from "@/components/tms/shell/ThemeSwitcher";

function mockSystem(dark: boolean) {
  const listeners = new Set<(e: { matches: boolean }) => void>();
  const mq = {
    matches: dark,
    addEventListener: (_: string, f: (e: { matches: boolean }) => void) => listeners.add(f),
    removeEventListener: (_: string, f: (e: { matches: boolean }) => void) => listeners.delete(f),
  };
  window.matchMedia = vi.fn(() => mq) as never;
  return (next: boolean) => {
    mq.matches = next;
    listeners.forEach((f) => f({ matches: next }));
  };
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.className = "";
  document.documentElement.style.colorScheme = "";
});
afterEach(() => vi.restoreAllMocks());

describe("theme helpers", () => {
  it("accepts only the three preferences and resolves system by the device", () => {
    expect(["light", "dark", "system"].every(isPreference)).toBe(true);
    expect(isPreference("blue")).toBe(false);
    expect(isPreference(null)).toBe(false);
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("reads the stored choice, ignoring junk and unavailable storage", () => {
    expect(readPreference()).toBe("system");
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    expect(readPreference()).toBe("dark");
    window.localStorage.setItem(THEME_STORAGE_KEY, "purple");
    expect(readPreference()).toBe("system");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readPreference()).toBe("system");
  });

  it("applies the dark class and color scheme", () => {
    applyTheme("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
    applyTheme("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("the pre-paint script makes the same decision as the provider", () => {
    const run = (stored: string | null, systemDark: boolean) => {
      document.documentElement.className = "";
      window.localStorage.clear();
      if (stored) window.localStorage.setItem(THEME_STORAGE_KEY, stored);
      mockSystem(systemDark);
      new Function(THEME_INIT_SCRIPT)();
      return document.documentElement.classList.contains("dark");
    };
    expect(run(null, false)).toBe(false);
    expect(run(null, true)).toBe(true);
    expect(run("dark", false)).toBe(true);
    expect(run("light", true)).toBe(false);
    expect(run("garbage", true)).toBe(true); // junk behaves like no choice: follow the device
  });
});

describe("ThemeProvider", () => {
  it("follows the device until a choice is made, and reacts when the device changes", () => {
    const flip = mockSystem(false);
    const { result } = renderHook(() => useTheme(), { wrapper: ThemeProvider });
    expect(result.current).toMatchObject({ preference: "system", resolved: "light" });
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    act(() => flip(true));
    expect(result.current.resolved).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("applies and remembers a choice, and forgets it for system", () => {
    mockSystem(false);
    const { result } = renderHook(() => useTheme(), { wrapper: ThemeProvider });
    act(() => result.current.setPreference("dark"));
    expect(result.current.resolved).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    act(() => result.current.setPreference("system"));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("starts from the stored choice, and keeps working when storage throws", () => {
    mockSystem(false);
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    const stored = renderHook(() => useTheme(), { wrapper: ThemeProvider });
    expect(stored.result.current.resolved).toBe("dark");
    stored.unmount();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    const { result } = renderHook(() => useTheme(), { wrapper: ThemeProvider });
    act(() => result.current.setPreference("light"));
    expect(result.current.resolved).toBe("light");
  });

  it("picks up a change made in another tab", () => {
    mockSystem(false);
    const { result } = renderHook(() => useTheme(), { wrapper: ThemeProvider });
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: THEME_STORAGE_KEY, newValue: "dark" }),
      );
    });
    expect(result.current.preference).toBe("dark");
  });
});

describe("ThemeSwitcher", () => {
  it("offers light, dark and system, marks the current one and switches", async () => {
    mockSystem(false);
    render(
      <ThemeProvider>
        <ThemeSwitcher />
      </ThemeProvider>,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "Theme" }), { key: "Enter" });
    expect(screen.getByRole("menuitemradio", { name: "System" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Dark" }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    fireEvent.keyDown(screen.getByRole("button", { name: "Theme" }), { key: "Enter" });
    expect(screen.getByRole("menuitemradio", { name: "Dark" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("menuitemradio", { name: "System" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });
});
