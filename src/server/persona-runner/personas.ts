export interface Persona {
  id: string;
  role: "owner" | "admin" | "manager" | "translator" | "reviewer" | "viewer";
  platformAdmin?: boolean;
  goals: readonly string[];
}

export const personaVersion = "1";
export const personas: readonly Persona[] = [
  { id: "owner", role: "owner", goals: ["onboarding", "projects", "settings", "delivery"] },
  { id: "admin", role: "admin", goals: ["team", "settings", "reporting"] },
  { id: "manager", role: "manager", goals: ["projects", "workflows", "reporting"] },
  { id: "translator", role: "translator", goals: ["content", "translation", "help"] },
  { id: "reviewer", role: "reviewer", goals: ["review", "collaboration", "ai"] },
  { id: "viewer", role: "viewer", goals: ["content", "collaboration", "help"] },
  { id: "developer", role: "manager", goals: ["delivery", "integration", "content"] },
  { id: "platform-admin", role: "owner", platformAdmin: true, goals: ["platform-administration"] },
];
