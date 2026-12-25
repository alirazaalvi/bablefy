import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Review } from "../Review";
import type { Report } from "@/server/persona-reports/schema";

const flow = { persona: "viewer", goal: "help", environment: "local" };
const report: Report = {
  runId: "first",
  status: "interrupted",
  coverage: [{ ...flow, status: "not_attempted", reason: "Run interrupted" }],
  sessions: [],
  findings: [],
};
it("marks incomplete coverage even without findings", () => {
  render(<Review report={report} baseline={null} />);
  expect(screen.getByRole("status")).toHaveTextContent(/Interrupted/);
  expect(screen.getByText("Run interrupted")).toBeVisible();
  expect(screen.getByText("Not attempted")).toBeVisible();
  expect(screen.queryByText("Repeated")).toBeNull();
});
it("separates recommendations from observed evidence and compares matched findings", () => {
  const finding: Report["findings"][number] = {
    key: "help",
    severity: "medium",
    observed: "Link hidden",
    expected: "Link visible",
    hypothesis: "Maybe clipped",
    recommendation: "Move the link",
    occurrences: [{ ...flow, evidence: "Event 1", steps: ["Open sidebar"] }],
  };
  render(
    <Review
      report={{
        ...report,
        status: "complete",
        coverage: [{ ...flow, status: "completed" }],
        findings: [finding, { ...finding, key: "other", observed: "Link truncated" }],
      }}
      baseline={{ runId: "prior", findings: [finding] }}
    />,
  );
  expect(screen.getByRole("heading", { name: "Link hidden" })).toBeVisible();
  expect(screen.getByText("New")).toBeVisible();
  expect(screen.getByText("Repeated")).toBeVisible();
  expect(screen.getAllByText("Hypothesis")[0]).toBeVisible();
  expect(screen.getAllByText("Recommendation")[0]).toBeVisible();
  expect(screen.getAllByText("Event 1")[0]).toBeVisible();
});
