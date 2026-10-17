/** Every authenticated screen with a heading that proves it rendered real content. */
export const SCREENS = [
  { name: "Dashboard", load: () => import("@/routes/_authenticated/index"), heading: "Dashboard" },
  { name: "Projects", load: () => import("@/routes/_authenticated/projects"), heading: "Projects" },
  {
    name: "Project detail",
    load: () => import("@/routes/_authenticated/projects_.$projectId"),
    heading: "mobile-app",
  },
  { name: "Strings", load: () => import("@/routes/_authenticated/strings"), heading: "Strings" },
  {
    name: "AI Workflows",
    load: () => import("@/routes/_authenticated/workflows"),
    heading: "AI Workflows",
  },
  {
    name: "Glossaries & Memory",
    load: () => import("@/routes/_authenticated/glossaries"),
    heading: "Glossaries & Memory",
  },
  {
    name: "Team & RBAC",
    load: () => import("@/routes/_authenticated/team"),
    heading: "Team & RBAC",
  },
  { name: "Settings", load: () => import("@/routes/_authenticated/settings"), heading: "Settings" },
] as const;
