import type { Persona } from "./personas";

export type Coverage = {
  persona: string;
  role: string;
  goal: string;
  status: "not_attempted" | "completed" | "blocked" | "incomplete";
  reason?: string;
};

export function initializeCoverage(personas: readonly Persona[], configured: ReadonlySet<string>): Coverage[] {
  return personas.flatMap((persona) => persona.goals.map((goal) => ({
    persona: persona.id,
    role: persona.role,
    goal,
    status: "not_attempted" as const,
    ...(!configured.has(persona.id) ? { reason: "Credentials not configured" } : {}),
  })));
}

export function coverageComplete(coverage: readonly Coverage[]): boolean {
  return coverage.length > 0 && coverage.every((row) => row.status !== "not_attempted");
}
