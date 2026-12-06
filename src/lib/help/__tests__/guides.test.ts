import { describe, expect, it } from "vitest";
import { guides, searchGuides, guideForPath, helpHandoff } from "../guides";

describe("help guides", () => {
  it("finds tasks and shows no matches for unknown terms", () => {
    expect(searchGuides("translation").some((guide) => guide.id === "translate")).toBe(true);
    expect(searchGuides("unfindable-phrase")).toEqual([]);
  });

  it("opens relevant help for the current screen", () => {
    expect(guideForPath("/strings")).toBe("strings");
    expect(guideForPath("/settings")).toBe("settings");
  });

  it("includes guides for the main platform workflows", () => {
    expect(guides.map((guide) => guide.id)).toEqual(
      expect.arrayContaining([
        "start",
        "projects",
        "strings",
        "translate",
        "glossary",
        "workflows",
        "team",
        "settings",
        "delivery",
      ]),
    );
  });

  it("only accepts a handoff for a project in the active organization", () => {
    const params = new URLSearchParams("help=translate&org=org1&project=p1");
    expect(helpHandoff(params, "org1", [{ id: "p1" }])).toEqual({
      projectId: "p1",
      prompt: "Translate what is missing.",
    });
    expect(helpHandoff(params, "org2", [{ id: "p1" }])).toBeNull();
    expect(helpHandoff(params, "org1", [{ id: "p2" }])).toBeNull();
  });
});
