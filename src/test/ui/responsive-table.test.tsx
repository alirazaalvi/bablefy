import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ResponsiveTable } from "@/components/tms/ResponsiveTable";

// Covers UX-3: tables scroll inside their container rather than the page.
describe("ResponsiveTable", () => {
  it("wraps content in a horizontally scrolling container with a minimum width", () => {
    render(
      <ResponsiveTable minWidth={800}>
        <table>
          <tbody>
            <tr>
              <td>cell</td>
            </tr>
          </tbody>
        </table>
      </ResponsiveTable>,
    );
    const wrapper = screen.getByTestId("responsive-table");
    expect(wrapper.className).toContain("overflow-x-auto");
    expect((wrapper.firstElementChild as HTMLElement).style.minWidth).toBe("800px");
    expect(screen.getByText("cell")).toBeInTheDocument();
  });
});
