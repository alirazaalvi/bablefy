// DASH-7: which rows a person gets, in what order, and where each one leads.
import { describe, expect, it } from "vitest";
import {
  buildAttention,
  persona,
  type AttentionCount,
  type Permissions,
  type Sources,
} from "@/lib/dashboard/attention";

const count = (over: Partial<AttentionCount> = {}): AttentionCount => ({
  projectId: "p1",
  project: "web",
  locale: "de",
  missing: 0,
  missingWords: 0,
  rejected: 0,
  outdated: 0,
  outdatedOffline: 0,
  review: 0,
  lowConfidence: 0,
  mine: true,
  ...over,
});
const none: Permissions = {
  edit: false,
  approve: false,
  ai: false,
  configure: false,
  importFiles: false,
  tasks: false,
};
const manager: Permissions = {
  edit: true,
  approve: true,
  ai: true,
  configure: true,
  importFiles: true,
  tasks: true,
};
const translator: Permissions = { ...none, edit: true, ai: true };
const reviewer: Permissions = { ...none, approve: true };
const base: Sources = {
  env: "production",
  projects: [{ id: "p1", name: "web" }],
  projectId: null,
  userId: "u1",
  now: new Date("2026-11-26T12:00:00Z"),
};
const run = (over = {}) => ({
  id: "r1",
  workflow_id: "w1",
  project_id: "p1",
  status: "failed",
  error: "quota exceeded",
  created_at: "2026-11-25T12:00:00Z",
  ...over,
});
const kinds = (s: Partial<Sources>, may: Permissions) =>
  buildAttention({ ...base, ...s }, may).map((r) => r.kind);

describe("what needs attention", () => {
  const everything: Partial<Sources> = {
    counts: [
      count({
        missing: 3,
        missingWords: 9,
        review: 2,
        rejected: 1,
        outdated: 2,
        outdatedOffline: 1,
      }),
    ],
    runs: [run()],
  };

  it("leads with what each person can act on", () => {
    expect(persona(manager)).toBe("manager");
    expect(persona(translator)).toBe("translator");
    expect(persona(reviewer)).toBe("reviewer");
    expect(persona(none)).toBe("viewer");
    expect(kinds(everything, manager)).toEqual([
      "run",
      "offline",
      "outdated",
      "review",
      "rejected",
      "missing",
    ]);
    expect(kinds(everything, translator).slice(0, 2)).toEqual(["rejected", "missing"]);
    expect(kinds(everything, reviewer)).toEqual(["offline", "review", "outdated"]);
    expect(kinds(everything, none)).toEqual(["offline"]);
  });

  it("puts a project's languages in one row, each with its own link and AI action", () => {
    const [row] = buildAttention(
      {
        ...base,
        counts: [
          count({ missing: 2, missingWords: 5 }),
          count({ locale: "es", missing: 7, missingWords: 20 }),
        ],
      },
      manager,
    );
    expect(row!.title).toBe("9 missing translations in web");
    expect(row!.reason).toContain("25 source words");
    expect(row!.chips!.map((c) => c.chip.locale)).toEqual(["es", "de"]);
    expect(row!.chips![0]!.action).toMatchObject({
      to: "/strings",
      search: { project: "p1", locale: "es", status: "untranslated" },
    });
    expect(row!.chips![0]!.also).toMatchObject({ type: "translate", locales: ["es"] });
    expect(row!.actions[0]).toMatchObject({ type: "translate", locales: ["es", "de"] });
  });

  it("leaves out languages a person is not assigned to", () => {
    expect(kinds({ counts: [count({ missing: 2, mine: false })] }, translator)).toEqual([]);
  });

  it("ignores a failure that a later run replaced, and old ones", () => {
    expect(kinds({ runs: [run({ id: "r2", status: "succeeded" }), run()] }, manager)).toEqual([]);
    expect(kinds({ runs: [run({ created_at: "2026-10-01T00:00:00Z" })] }, manager)).toEqual([]);
  });

  it("offers to retry a sync in the direction that failed", () => {
    const [row] = buildAttention(
      {
        ...base,
        syncs: [{ project_id: "p1", direction: "both", repo: "a/b", last_error: "401" }],
        jobs: [
          {
            id: "j1",
            project_id: "p1",
            kind: "repo_sync",
            status: "failed",
            payload: { direction: "push" },
            error: "401",
            created_at: "2026-11-26T00:00:00Z",
          },
        ],
      },
      manager,
    );
    expect(row!.actions[0]).toMatchObject({ type: "retry-sync", direction: "push" });
    // The same failure is not listed a second time as a job.
    expect(
      kinds(
        { syncs: [{ project_id: "p1", direction: "pull", repo: "a/b", last_error: "x" }] },
        manager,
      ),
    ).toEqual(["sync"]);
  });

  it("shows overdue tasks to the assignee and to people who manage tasks", () => {
    const task = {
      id: "t1",
      project_id: "p1",
      project_name: "web",
      title: "German launch",
      kind: "translate" as const,
      locale: "de",
      status: "open" as const,
      due_date: "2026-11-01",
      created_at: "",
      total: 10,
      done: 4,
      assignees: [{ user_id: "u2", email: "x@y.z", display_name: null }],
    };
    expect(kinds({ tasks: [task] }, translator)).toEqual([]);
    expect(kinds({ tasks: [task] }, manager)).toEqual(["overdue"]);
    expect(kinds({ tasks: [task], userId: "u2" }, translator)).toEqual(["overdue"]);
  });

  it("mentions credits only when they are running out", () => {
    expect(kinds({ credits: { used: 10, quota: 100, pct: 10 } }, manager)).toEqual([]);
    expect(kinds({ credits: { used: 90, quota: 100, pct: 90 } }, manager)).toEqual(["credits"]);
  });
});
