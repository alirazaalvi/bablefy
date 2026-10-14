import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PageHeader, Pill, STATUS_META, StatusBadge, type Status } from "@/components/tms/status";

// Covers UX-1 / UX-2 for the shared status primitives.
describe("status primitives", () => {
  const all: Status[] = ["untranslated", "draft", "ai", "review", "approved", "rejected"];

  it.each(all)("renders a labelled badge for %s using only token classes", (s) => {
    render(<StatusBadge status={s} />);
    expect(screen.getByText(STATUS_META[s].label)).toBeInTheDocument();
    expect(JSON.stringify(STATUS_META[s])).not.toMatch(/#[0-9a-f]{3,8}/i);
  });

  it("distinguishes success, warning, danger and info semantics", () => {
    expect(STATUS_META.approved.text).toBe("text-success");
    expect(STATUS_META.review.text).toBe("text-warning");
    expect(STATUS_META.untranslated.text).toBe("text-danger");
    expect(STATUS_META.ai.text).toBe("text-ai");
  });

  it("renders the page heading as an h1 with subtitle and actions", () => {
    render(<PageHeader title="Strings" subtitle="main" actions={<Pill>3 tags</Pill>} />);
    expect(screen.getByRole("heading", { level: 1, name: "Strings" })).toBeInTheDocument();
    expect(screen.getByText("main")).toBeInTheDocument();
    expect(screen.getByText("3 tags")).toBeInTheDocument();
  });
});
