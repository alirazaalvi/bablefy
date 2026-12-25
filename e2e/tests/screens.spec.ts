import { expect, test } from "@playwright/test";
import {
  addKey,
  createProject,
  makePlatformAdmin,
  signUpWithOrg,
  sql,
  uniqueEmail,
} from "../support/app";
import { inspectScreen, watch, type ScreenReport } from "../support/tour";

// A walk through every screen of the app. Each one must load, show its heading, raise no script or server error,
// and pass the serious and critical accessibility rules, in the light and the dark theme.
const failures = (reports: ScreenReport[]) =>
  reports.filter((r) => r.problems.length).map((r) => `${r.path}: ${r.problems.join(" | ")}`);

test.describe("every screen", () => {
  test("signed-out screens", async ({ page }) => {
    const w = watch(page);
    const reports: ScreenReport[] = [];
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const [path, heading] of [
        ["/auth", "Sign in"],
        ["/auth?mode=up", "Create account"],
        ["/reset-password?token=not-a-real-token", "Choose a new password"],
        ["/verify-email?token=not-a-real-token", "Confirm your email"],
        ["/accept-invite", "Invitation link incomplete"],
        ["/accept-invite?token=not-a-real-token", /Invitation (not found|unavailable)/],
      ] as const) {
        const r = await inspectScreen(page, w, path, heading);
        reports.push({ ...r, path: `${scheme} ${r.path}` });
      }
    }
    expect(failures(reports)).toEqual([]);
  });

  test("a signed-in member sees every workspace screen", async ({ page }) => {
    const email = uniqueEmail("tour");
    await signUpWithOrg(page, email, "Tour Co");
    await createProject(page, "tour-app", "es, de");
    await addKey(page, "tour.hello", "Hello {name}");
    await addKey(page, "tour.bye", "Goodbye");
    // A task, so its detail screen exists.
    await page.goto("/tasks");
    await page.getByRole("button", { name: "New task" }).click();
    const dialog = page.getByRole("dialog", { name: "New task" });
    await dialog.getByLabel("Title").fill("Tour task");
    await dialog.getByLabel(email.split("@")[0]!).check();
    await dialog.getByRole("button", { name: "Create task" }).click();
    await expect(page.getByText("Task created")).toBeVisible();
    const taskHref = await page.getByRole("link", { name: /Tour task/ }).getAttribute("href");
    expect(taskHref).toMatch(/^\/tasks\//);
    await page.goto("/projects");
    const projectHref = await page.getByRole("link", { name: /tour-app/ }).getAttribute("href");
    expect(projectHref).toMatch(/^\/projects\//);

    const w = watch(page);
    const reports: ScreenReport[] = [];
    const screens: [string, string | RegExp][] = [
      ["/", "Dashboard"],
      ["/projects", "Projects"],
      [projectHref!, "tour-app"],
      ["/strings", "Strings"],
      ["/tasks", "Tasks"],
      [taskHref!, "Tour task"],
      ["/review", "Review queue"],
      ["/assistant", "Assistant"],
      ["/activity", "Activity"],
      ["/reports", "Reports"],
      ["/experience-reports", "Experience reports"],
      ["/workflows", "AI Workflows"],
      ["/glossaries", /Glossar/],
      ["/team", /Team/],
      ["/settings", "Settings"],
    ];
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const [path, heading] of screens) {
        const r = await inspectScreen(page, w, path, heading);
        reports.push({ ...r, path: `${scheme} ${r.path}` });
      }
    }
    expect(failures(reports)).toEqual([]);
  });

  test("a platform admin sees every admin screen", async ({ page }) => {
    const email = uniqueEmail("tour-admin");
    await signUpWithOrg(page, email, "Admin Tour Co");
    await createProject(page, "admin-tour", "es");
    await makePlatformAdmin(email);
    const orgId = (
      await sql<{ id: string }>("select id from public.organizations where name = 'Admin Tour Co'")
    )[0]!.id;
    const userId = (
      await sql<{ id: string }>("select id from auth.users where lower(email) = lower($1)", [email])
    )[0]!.id;
    await page.reload();

    const w = watch(page);
    const reports: ScreenReport[] = [];
    const screens: [string, string | RegExp][] = [
      ["/admin", "Overview"],
      ["/admin/tenants", /Tenants/],
      [`/admin/tenants/${orgId}`, "Admin Tour Co"],
      ["/admin/users", /Users/],
      [`/admin/users/${userId}`, email],
      ["/admin/plans", /Plans/],
      ["/admin/onboarding", /Onboarding/],
      ["/admin/issues", /Issues/],
      ["/admin/audit", /Audit/],
    ];
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const [path, heading] of screens) {
        const r = await inspectScreen(page, w, path, heading);
        reports.push({ ...r, path: `${scheme} ${r.path}` });
      }
    }
    expect(failures(reports)).toEqual([]);
  });

  test("an unknown address shows a helpful page instead of a blank one", async ({ page }) => {
    const w = watch(page);
    w.take();
    const res = await page.goto("/this/does/not/exist");
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("link", { name: /home|dashboard|sign in/i }).first()).toBeVisible();
    expect(w.take()).toEqual([]);
  });
});
