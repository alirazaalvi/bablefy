import { describe, expect, it } from "vitest";
import { personas, personaVersion } from "../personas";

describe("persona catalog", () => {
  it("defines representative roles and the platform journey areas", () => {
    expect(personaVersion).toBeTruthy();
    expect(personas.map((persona) => persona.id)).toEqual(
      expect.arrayContaining([
        "owner",
        "admin",
        "manager",
        "translator",
        "reviewer",
        "viewer",
        "developer",
        "platform-admin",
      ]),
    );
    expect(personas.flatMap((persona) => persona.goals)).toEqual(
      expect.arrayContaining([
        "onboarding",
        "projects",
        "content",
        "translation",
        "review",
        "collaboration",
        "ai",
        "help",
        "workflows",
        "reporting",
        "settings",
        "delivery",
      ]),
    );
  });
});

it("maps specialist personas to real organization roles", () => {
  expect(personas.find((persona) => persona.id === "developer")?.role).toBe("manager");
  expect(personas.find((persona) => persona.id === "platform-admin")).toMatchObject({role:"owner",platformAdmin:true});
});
