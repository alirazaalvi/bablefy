export interface Guide {
  id: string;
  title: string;
  summary: string;
  route: string;
  stepRoutes?: string[];
  permission?: string;
  steps: string[];
  assistantPrompt?: string;
}

export const guides: Guide[] = [
  {
    id: "start",
    title: "Get started",
    summary: "Go from a new organization to your first approved translation.",
    route: "/",
    stepRoutes: ["/projects", "/strings", "/review", "/projects"],
    steps: [
      "Create a project and choose its source and target languages.",
      "Add keys or import a source file on the Strings page.",
      "Translate the strings, then submit and approve them in the review queue.",
      "Export approved translations or connect your app for delivery.",
    ],
  },
  {
    id: "projects",
    title: "Create and manage projects",
    summary: "Organize languages, environments, repositories and AI settings.",
    route: "/projects",
    steps: [
      "Open Projects and create a project with a source language and target languages.",
      "Open the project to manage its languages, environments, repository and AI settings.",
      "Use environments to keep work separated before merging selected changes.",
    ],
  },
  {
    id: "strings",
    title: "Add and edit strings",
    summary: "Create keys, import files, add context and edit translations.",
    route: "/strings",
    steps: [
      "Choose a project and environment on Strings.",
      "Add a key or import a supported file.",
      "Open a key to edit translations, context, comments and history.",
      "Open Layout preview to fit the draft over a screenshot or a plain background. Adjust width and lines to check for overflow. Simulate expansion leaves your draft unchanged.",
      "Save a draft or submit it for review.",
    ],
  },
  {
    id: "translate",
    title: "Translate and review",
    summary: "Create translations with AI or by hand, then review and approve them.",
    route: "/review",
    stepRoutes: ["/strings", "/strings", "/review", "/strings"],
    steps: [
      "Open a key on Strings and enter a translation or request an AI translation.",
      "Check placeholders and quality findings, then submit the translation for review.",
      "Open the review queue to approve or reject pending translations.",
      "Approved translations can be exported or delivered to your app.",
    ],
    assistantPrompt: "Translate what is missing.",
  },
  {
    id: "glossary",
    title: "Use glossary and translation memory",
    summary: "Keep terminology and previously approved translations consistent.",
    route: "/glossaries",
    stepRoutes: ["/glossaries", "/glossaries", "/strings"],
    steps: [
      "Add glossary terms and translations for each language, including names that must not be translated.",
      "Browse translation memory to find previously approved segments.",
      "Use pre-translate on Strings to fill empty translations from memory.",
    ],
  },
  {
    id: "workflows",
    title: "Automate localization",
    summary: "Create workflows for extraction, translation, QA, review and publishing.",
    route: "/workflows",
    steps: [
      "Open AI Workflows and select a project.",
      "Configure steps in order, or describe a workflow for AI to propose.",
      "Run the workflow manually or configure a trigger.",
      "Inspect the run history to find failures and retry when needed.",
    ],
    assistantPrompt: "What workflows can I run for this project?",
  },
  {
    id: "team",
    title: "Invite your team",
    summary: "Invite members, assign roles and configure language access.",
    route: "/team",
    permission: "admin",
    steps: [
      "Open Team and invite a member by email with a role.",
      "Assign languages where needed for translators and reviewers.",
      "Review the permission matrix to control what each role can do.",
    ],
  },
  {
    id: "settings",
    title: "Configure your organization",
    summary: "Manage AI providers, API keys, webhooks, quality rules and environments.",
    route: "/settings",
    permission: "admin",
    steps: [
      "Open Settings and select the section you need.",
      "Connect an AI provider or configure model routing and budgets.",
      "Create API keys or webhooks for integrations, and review quality rules.",
    ],
  },
  {
    id: "figma",
    title: "Translate Figma text with JSON files",
    summary: "Round-trip selected Figma layers through a Bablefy JSON project.",
    route: "/strings",
    steps: [
      "Download the three plugin files to one folder. In the Figma desktop app, create a development plugin and copy its assigned id into the downloaded manifest. Import the downloaded manifest from Plugins → Development.",
      "Select your text layers or frames in Figma. Run Bablefy Translation Files and export source JSON. In Bablefy Strings, import the file into the source locale of a JSON project.",
      "Translate and review the strings in Bablefy. Export flat JSON for the target language, then select the original layers in Figma. Load the exported file, review the counts and apply the translations.",
    ],
  },
  {
    id: "delivery",
    stepRoutes: ["/review", "/strings", "/projects"],
    title: "Deliver translations",
    summary: "Export files, sync a repository or use over-the-air delivery and SDKs.",
    route: "/projects",
    steps: [
      "Approve translations before delivery.",
      "Export a file from Strings, or connect a repository in the project settings.",
      "Create a distribution in the project. In JavaScript, use createBablefy with its read-only URL and locale, then call init() and t(). The SDK is not yet published; use the sdk/js folder from the repository.",
    ],
  },
  {
    id: "tasks",
    title: "Assign and track work",
    summary: "Create tasks and follow progress across your team.",
    route: "/tasks",
    steps: [
      "Create a task for a project, language and type of work.",
      "Assign members and an optional due date.",
      "Open the task to follow its progress and navigate to the affected strings.",
    ],
    assistantPrompt: "Help me create a translation task.",
  },
  {
    id: "reports",
    title: "Understand progress",
    summary: "Inspect translation progress, activity, costs and AI usage.",
    route: "/reports",
    steps: [
      "Open Reports and choose the project or period you want to inspect.",
      "Compare progress by language and status, contributor activity and cost estimates.",
      "Review AI usage and score calibration to understand automation outcomes.",
    ],
  },
];

export function searchGuides(query: string): Guide[] {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return guides;
  return guides.filter((guide) =>
    [guide.title, guide.summary, ...guide.steps].join(" ").toLocaleLowerCase().includes(term),
  );
}

export function guideForPath(path: string): string {
  if (path === "/") return "start";
  if (path.startsWith("/review")) return "translate";
  if (path.startsWith("/glossaries")) return "glossary";
  if (path.startsWith("/assistant")) return "translate";
  return guides.find((guide) => path.startsWith(guide.route) && guide.route !== "/")?.id ?? "start";
}

export function helpHandoff(
  params: URLSearchParams,
  orgId: string,
  projects: { id: string }[],
): { projectId: string; prompt: string } | null {
  const projectId = params.get("project");
  const guide = guides.find((item) => item.id === params.get("help"));
  if (
    params.get("org") !== orgId ||
    !projectId ||
    !projects.some((project) => project.id === projectId) ||
    !guide?.assistantPrompt
  )
    return null;
  return { projectId, prompt: guide.assistantPrompt };
}
