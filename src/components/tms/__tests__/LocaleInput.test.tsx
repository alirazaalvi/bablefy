import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LocaleInput } from "@/components/tms/LocaleInput";

function Harness(props: { multiple?: boolean; exclude?: string[]; initial?: string }) {
  const [value, setValue] = useState(props.initial ?? "");
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <LocaleInput
        aria-label="Languages"
        value={value}
        onChange={setValue}
        multiple={props.multiple}
        exclude={props.exclude}
      />
      <output data-testid="value">{value}</output>
    </form>
  );
}
const box = () => screen.getByRole("combobox", { name: "Languages" });
const type = (v: string) => {
  fireEvent.focus(box());
  fireEvent.change(box(), { target: { value: v } });
};
const value = () => screen.getByTestId("value").textContent;
/** The option for exactly this language code (regional variants of the same language are separate options). */
const optionFor = (code: string) =>
  screen
    .getAllByRole("option")
    .find((o) => o.querySelector("span.font-mono")?.textContent === code);

describe("LocaleInput", () => {
  it("suggests languages by name and fills the code when one is chosen", () => {
    render(<Harness />);
    type("span");
    const option = optionFor("es")!;
    expect(option).toHaveTextContent("Spanish");
    fireEvent.mouseDown(option);
    expect(value()).toBe("es");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("lists every language on focus, to scroll through without typing", () => {
    render(<Harness />);
    fireEvent.focus(box());
    expect(screen.getAllByRole("option").length).toBeGreaterThan(150);
    expect(optionFor("da")).toBeTruthy();
    expect(optionFor("ur")).toBeTruthy();
  });

  it("shows popular languages on focus", () => {
    render(<Harness />);
    fireEvent.focus(box());
    expect(screen.getAllByRole("option").length).toBeGreaterThan(5);
    expect(optionFor("es")).toBeTruthy();
    expect(optionFor("pt-BR")).toBeTruthy();
  });

  it("builds a comma-separated list in multiple mode, replacing only the word being typed", () => {
    render(<Harness multiple />);
    type("ger");
    fireEvent.mouseDown(optionFor("de")!);
    expect(value()).toBe("de, ");
    type("de, jap");
    fireEvent.mouseDown(optionFor("ja")!);
    expect(value()).toBe("de, ja, ");
    expect(screen.getByText("German (de) · Japanese (ja)")).toBeTruthy();
  });

  it("does not offer what is already in the project or already typed", () => {
    render(<Harness multiple exclude={["en-US", "fr"]} initial="es, " />);
    fireEvent.focus(box());
    expect(optionFor("fr")).toBeUndefined(); // already in the project
    expect(optionFor("es")).toBeUndefined(); // already typed
    type("es, fre");
    expect(optionFor("fr")).toBeUndefined();
    expect(optionFor("fr-CA")).toBeTruthy(); // a regional variant is a different language to translate into
  });

  it("lets you use any valid code that is not in the list, and not an invalid one", () => {
    render(<Harness />);
    type("tlh-x1");
    expect(screen.getByRole("option", { name: /Use “tlh-x1”/ })).toBeTruthy();
    type("not a code!");
    expect(screen.queryByRole("option", { name: /Use/ })).toBeNull();
  });

  it("supports the keyboard: arrows move, Enter picks without submitting, Escape closes", () => {
    render(<Harness />);
    type("de");
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    expect(box().getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[1]!.id);
    fireEvent.keyDown(box(), { key: "ArrowUp" });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(value()).toBe("de");
    type("fr");
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("keeps plain typing working: a typed list is passed through untouched", () => {
    render(<Harness multiple />);
    fireEvent.change(box(), { target: { value: "es, de, pt-BR" } });
    expect(value()).toBe("es, de, pt-BR");
  });
});
