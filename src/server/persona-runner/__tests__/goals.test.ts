import { describe, expect, it } from "vitest";
import { personas } from "../personas";
import { goals } from "../goals";

describe("persona goals", () => {
  it("gives every configured persona goal an observable objective", () => {
    const byId = new Map(goals.map((goal) => [goal.id, goal]));
    expect(byId.size).toBe(goals.length);
    for (const persona of personas) for (const id of persona.goals) {
      expect(byId.get(id)?.objective.length).toBeGreaterThan(15);
      expect(byId.get(id)?.expected.length).toBeGreaterThan(15);
    }
  });
});
