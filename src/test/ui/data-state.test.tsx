import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DataState } from "@/components/tms/DataState";

// Covers UX-6: distinct loading, empty and error states with Retry.
describe("DataState", () => {
  it("shows a busy status while loading", () => {
    render(<DataState isLoading>content</DataState>);
    expect(screen.getByRole("status", { name: "Loading" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("content")).toBeNull();
  });

  it("shows the error and re-issues the query on Retry", () => {
    const onRetry = vi.fn();
    render(
      <DataState error={new Error("boom")} onRetry={onRetry}>
        content
      </DataState>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("boom");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("shows the empty state with its message", () => {
    render(
      <DataState isEmpty emptyTitle="No projects yet" emptyDescription="Create one to get started">
        content
      </DataState>,
    );
    expect(screen.getByText("No projects yet")).toBeInTheDocument();
    expect(screen.getByText("Create one to get started")).toBeInTheDocument();
  });

  it("renders children when there is data", () => {
    render(<DataState>content</DataState>);
    expect(screen.getByText("content")).toBeInTheDocument();
  });

  it("prefers loading over error over empty", () => {
    render(
      <DataState isLoading error={new Error("x")} isEmpty>
        c
      </DataState>,
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
