import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setupProgress, setupSteps, type SetupInput } from "../setup";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, search }: { children: React.ReactNode; to: string; search?: unknown }) => (
    <a href={`${to}${search ? `?${JSON.stringify(search)}` : ""}`}>{children}</a>
  ),
}));
const { GettingStarted } = await import("../GettingStarted");

const base: SetupInput = {
  projects: 0,
  keys: 0,
  translated: false,
  approved: false,
  canCreateProject: true,
  canManageKeys: true,
};
const ids = (i: Partial<SetupInput>) =>
  setupSteps({ ...base, ...i }).map((s) => `${s.id}:${s.done ? "done" : "todo"}`);

describe("setup steps follow what the organization already has", () => {
  it("starts with nothing done and ends with the required steps done", () => {
    expect(ids({})).toEqual([
      "project:todo",
      "strings:todo",
      "translate:todo",
      "review:todo",
      "connect:todo",
    ]);
    expect(ids({ projects: 1 })[0]).toBe("project:done");
    expect(ids({ projects: 1, keys: 3 }).slice(0, 2)).toEqual(["project:done", "strings:done"]);
    const all = setupSteps({ ...base, projects: 1, keys: 3, translated: true, approved: true });
    expect(setupProgress(all)).toEqual({ done: 4, total: 4, complete: true });
  });

  it("never shows a step as done before the one it builds on", () => {
    expect(ids({ keys: 5, translated: true, approved: true })).toEqual([
      "project:todo",
      "strings:todo",
      "translate:todo",
      "review:todo",
      "connect:todo",
    ]);
    expect(ids({ projects: 1, translated: true, approved: true }).slice(0, 4)).toEqual([
      "project:done",
      "strings:todo",
      "translate:todo",
      "review:todo",
    ]);
  });

  it("an optional step never holds setup open", () => {
    const steps = setupSteps({ ...base, projects: 1, keys: 1, translated: true, approved: true });
    expect(steps.find((s) => s.id === "connect")).toMatchObject({ done: false, optional: true });
    expect(setupProgress(steps).complete).toBe(true);
    expect(setupProgress(setupSteps(base))).toEqual({ done: 0, total: 4, complete: false });
  });

  it("only offers an action the person may take and that makes sense yet", () => {
    expect(setupSteps(base)[0]!.actions.map((a) => a.label)).toEqual(["Create a project"]);
    expect(setupSteps({ ...base, canCreateProject: false })[0]).toMatchObject({ actions: [] });
    expect(setupSteps({ ...base, canCreateProject: false })[0]!.detail).toContain(
      "Ask an owner or admin",
    );
    expect(setupSteps(base)[1]!.actions).toEqual([]); // no project to add strings to
    expect(setupSteps({ ...base, projects: 1 })[1]!.actions.map((a) => a.label)).toEqual([
      "Import a file",
      "Add a key",
    ]);
    expect(setupSteps({ ...base, projects: 1, canManageKeys: false })[1]!.actions).toEqual([]);
    expect(setupSteps({ ...base, projects: 1 })[2]!.actions).toEqual([]); // nothing to translate yet
    expect(setupSteps({ ...base, projects: 1, keys: 2 })[2]!.actions[0]).toMatchObject({
      search: { action: "ai" },
    });
  });
});

describe("the getting-started card", () => {
  it("highlights the next step with its buttons, shows progress, and lets it be hidden", () => {
    const hide = vi.fn();
    render(<GettingStarted steps={setupSteps({ ...base, projects: 1 })} onDismiss={hide} />);
    const card = screen.getByRole("region", { name: "Getting started" });
    expect(within(card).getByRole("progressbar", { name: "Setup progress" })).toHaveAttribute(
      "aria-valuenow",
      "1",
    );
    expect(within(card).getByText("1 of 4 done")).toBeInTheDocument();
    const current = within(card)
      .getAllByRole("listitem")
      .find((li) => li.getAttribute("aria-current") === "step")!;
    expect(current).toHaveTextContent("Add your strings");
    expect(within(current).getByRole("link", { name: "Import a file" })).toHaveAttribute(
      "href",
      expect.stringContaining('"action":"import"'),
    );
    expect(within(current).getByRole("link", { name: "Add a key" })).toBeInTheDocument();
    expect(within(card).getByText("(done)")).toBeInTheDocument();
    within(card).getByRole("button", { name: "Hide for now" }).click();
    expect(hide).toHaveBeenCalled();
  });
});
