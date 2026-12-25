export const goalVersion = "1";
export interface Goal {
  id: string;
  objective: string;
  expected: string;
}

export const goals: readonly Goal[] = [
  {
    id: "onboarding",
    objective: "Create an organization and find the next setup step.",
    expected: "The dashboard shows the new organization and setup guidance.",
  },
  {
    id: "projects",
    objective: "Create a project with a source and target language.",
    expected: "The project appears with the selected languages.",
  },
  {
    id: "settings",
    objective: "Locate the organization settings relevant to the persona.",
    expected: "An authorized member can open settings or receives a clear restriction.",
  },
  {
    id: "delivery",
    objective: "Find how approved translations can reach an application.",
    expected: "An authorized member can locate export or distribution controls.",
  },
  {
    id: "team",
    objective: "Find how to invite a member with a translator role.",
    expected: "The invitation form explains the role and required email address.",
  },
  {
    id: "reporting",
    objective: "Inspect translation progress for the project.",
    expected: "The report shows progress for the chosen project or explains access restrictions.",
  },
  {
    id: "workflows",
    objective: "Find how to run a localization workflow for a project.",
    expected: "Workflow steps and the control to start a run are discoverable.",
  },
  {
    id: "content",
    objective: "Find a key and inspect its source text and translation.",
    expected: "The key editor shows source text and the relevant translation.",
  },
  {
    id: "translation",
    objective: "Translate an assigned key and submit it for review.",
    expected: "The target translation appears in review status.",
  },
  {
    id: "help",
    objective: "Find guidance for translating a string in the application.",
    expected: "Help shows a relevant next step and a usable destination.",
  },
  {
    id: "review",
    objective: "Review a submitted translation and approve it when permitted.",
    expected: "The translation is approved or the application explains why approval is blocked.",
  },
  {
    id: "collaboration",
    objective: "Find comments or suggestions on a translation.",
    expected: "The member can inspect the collaboration controls permitted to their role.",
  },
  {
    id: "ai",
    objective: "Find how AI translation or review assists a project.",
    expected: "The available AI action and its review requirements are visible.",
  },
  {
    id: "integration",
    objective: "Find the credentials or instructions for connecting a development tool.",
    expected: "The developer can locate an API key, CLI or integration setup path.",
  },
  {
    id: "platform-administration",
    objective: "Inspect the platform overview and identify a failed job.",
    expected: "An authorized platform administrator can find the issues view.",
  },
];
