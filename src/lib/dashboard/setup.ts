// The steps that take a new organization from nothing to a published translation, worked out from what it already has.
export interface SetupInput {
  projects: number;
  keys: number;
  /** Anything has been translated (by AI or a person). */
  translated: boolean;
  /** At least one translation is approved. */
  approved: boolean;
  canCreateProject: boolean;
  canManageKeys: boolean;
}

export interface SetupAction {
  label: string;
  to: "/projects" | "/strings" | "/review";
  /** Opens a dialog on arrival. */
  search?: { new: true } | { action: "add" | "import" | "ai" };
}

export interface SetupStep {
  id: "project" | "strings" | "translate" | "review" | "connect";
  title: string;
  detail: string;
  done: boolean;
  /** Shown and offered, but not needed to call setup finished. */
  optional: boolean;
  actions: SetupAction[];
}

export function setupSteps(raw: SetupInput): SetupStep[] {
  // A step cannot be done before the one it builds on, whatever the figures say (a deleted project, stale numbers).
  const i: SetupInput = {
    ...raw,
    keys: raw.projects > 0 ? raw.keys : 0,
    translated: raw.projects > 0 && raw.keys > 0 && raw.translated,
    approved: raw.projects > 0 && raw.keys > 0 && raw.translated && raw.approved,
  };
  return [
    {
      id: "project",
      title: "Create a project",
      detail: i.canCreateProject
        ? "A project holds your strings and the languages you translate them into."
        : "A project holds your strings and languages. Ask an owner or admin to create one.",
      done: i.projects > 0,
      optional: false,
      actions: i.canCreateProject
        ? [{ label: "Create a project", to: "/projects", search: { new: true } }]
        : [],
    },
    {
      id: "strings",
      title: "Add your strings",
      detail:
        "Import the file you already have (JSON, YAML, XLIFF and more), or add keys one by one.",
      done: i.keys > 0,
      optional: false,
      actions:
        i.projects > 0 && i.canManageKeys
          ? [
              { label: "Import a file", to: "/strings", search: { action: "import" } },
              { label: "Add a key", to: "/strings", search: { action: "add" } },
            ]
          : [],
    },
    {
      id: "translate",
      title: "Translate with AI",
      detail:
        "Fill every untranslated string in one click. Text a person wrote is never replaced, and you can undo a whole run.",
      done: i.translated,
      optional: false,
      actions:
        i.keys > 0
          ? [{ label: "Translate with AI", to: "/strings", search: { action: "ai" } }]
          : [],
    },
    {
      id: "review",
      title: "Review and approve",
      detail: "Approve what you trust. The review queue lists the riskiest translations first.",
      done: i.approved,
      optional: false,
      actions: i.translated ? [{ label: "Open the review queue", to: "/review" }] : [],
    },
    {
      id: "connect",
      title: "Connect your app",
      detail:
        "Publish translations over the air, or pull them with the CLI, the SDKs or your AI agent.",
      done: false,
      optional: true,
      actions: i.approved ? [{ label: "See how", to: "/projects" }] : [],
    },
  ];
}

/** Required steps finished, and how many there are. */
export function setupProgress(steps: SetupStep[]): {
  done: number;
  total: number;
  complete: boolean;
} {
  const required = steps.filter((s) => !s.optional);
  const done = required.filter((s) => s.done).length;
  return { done, total: required.length, complete: done === required.length };
}
