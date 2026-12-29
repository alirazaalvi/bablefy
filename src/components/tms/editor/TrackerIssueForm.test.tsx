import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TrackerIssueForm } from "./TrackerIssueForm";

const create = vi.hoisted(() => vi.fn());
vi.mock("@/lib/projects/tracker-issue.functions", () => ({ createTrackerIssueFn: create }));

it("files a Linear issue and clears the credential while keeping a link for recovery", async () => {
  const orgId = "10cd2268-f9b3-4a26-a86d-d876b26828d3";
  const keyId = "8e8894a8-5dad-45ae-8c11-b7e7b91011f3";
  const teamId = "44ebf29b-ad5e-46e7-9e28-4c2510a75281";
  const url = "https://linear.app/acme/issue/T-7/example";
  create.mockResolvedValueOnce({ url, linked: false });
  const onLinked = vi.fn();
  render(<TrackerIssueForm orgId={orgId} keyId={keyId} locale="es" onLinked={onLinked} />);
  fireEvent.click(screen.getByText("Create in Jira or Linear"));
  fireEvent.change(screen.getByLabelText("Issue tracker"), { target: { value: "linear" } });
  fireEvent.change(screen.getByLabelText("Linear team UUID"), { target: { value: teamId } });
  const secret = screen.getByLabelText("Linear API key");
  fireEvent.change(secret, { target: { value: "fake-api-key" } });
  fireEvent.change(screen.getByLabelText("Note for the tracker"), {
    target: { value: "Check wording" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create issue in Linear" }));
  await waitFor(() =>
    expect(create).toHaveBeenCalledWith({
      data: {
        orgId,
        keyId,
        locale: "es",
        note: "Check wording",
        target: { provider: "linear", teamId, token: "fake-api-key" },
      },
    }),
  );
  expect(secret).toHaveValue("");
  expect(await screen.findByRole("link", { name: "Open created issue" })).toHaveAttribute(
    "href",
    url,
  );
  expect(onLinked).not.toHaveBeenCalled();
});
