import { describe, expect, it, vi } from "vitest";
import { createTrackerIssue } from "../trackers";

function fixture(options: { denied?: boolean; linkFails?: boolean } = {}) {
  const supabase = {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data:
              table === "keys"
                ? {
                    org_id: "org",
                    project_id: "project",
                    name: "home.title",
                    source_text: "private",
                  }
                : { org_id: "org", archived_at: null },
            error: null,
          }),
        }),
      }),
    }),
    rpc: vi.fn(async (name: string) => ({
      data: null,
      error:
        (name === "require_permission" && options.denied) ||
        (name === "link_key_issue" && options.linkFails)
          ? { message: "Denied" }
          : null,
    })),
  };
  return { supabase, fetcher: vi.fn<typeof fetch>() };
}

const input = {
  keyId: "key",
  orgId: "org",
  locale: "es",
  note: "Please review",
};
const linear = { provider: "linear" as const, token: "secret", teamId: "team" };
const jira = {
  provider: "jira" as const,
  token: "secret",
  site: "bablefy",
  email: "owner@example.test",
  projectKey: "APP",
  issueTypeId: "10001",
};

describe("external issue creation", () => {
  it("creates and links a Linear issue without transmitting source text", async () => {
    const deps = fixture();
    const url = "https://linear.app/example/issue/APP-1/title";
    deps.fetcher.mockResolvedValue(
      Response.json({ data: { issueCreate: { success: true, issue: { url } } } }),
    );
    await expect(createTrackerIssue(deps, { ...input, target: linear })).resolves.toEqual({
      url,
      linked: true,
    });
    const [endpoint, request] = deps.fetcher.mock.calls[0]!;
    expect(endpoint).toBe("https://api.linear.app/graphql");
    expect(request?.redirect).toBe("error");
    expect(request?.body).toContain("Please review");
    expect(request?.body).not.toContain("private");
    expect(deps.supabase.rpc).toHaveBeenCalledWith(
      "link_key_issue",
      expect.objectContaining({ _key: "key", _url: url }),
    );
  });

  it("returns the created Jira URL for manual linking when the local link fails", async () => {
    const deps = fixture({ linkFails: true });
    deps.fetcher.mockResolvedValue(Response.json({ key: "APP-7" }, { status: 201 }));
    await expect(createTrackerIssue(deps, { ...input, target: jira })).resolves.toEqual({
      url: "https://bablefy.atlassian.net/browse/APP-7",
      linked: false,
    });
    expect(deps.fetcher.mock.calls[0]?.[0]).toBe("https://bablefy.atlassian.net/rest/api/3/issue");
    const payload = JSON.parse(String(deps.fetcher.mock.calls[0]?.[1]?.body));
    expect(payload.fields).toMatchObject({
      description: { type: "doc", version: 1 },
      project: { key: "APP" },
      issuetype: { id: "10001" },
    });
  });

  it("blocks unauthorized, cross-tenant and invalid Jira destinations before network access", async () => {
    const denied = fixture({ denied: true });
    await expect(createTrackerIssue(denied, { ...input, target: linear })).rejects.toThrow(
      "Permission",
    );
    expect(denied.fetcher).not.toHaveBeenCalled();
    const wrongOrg = fixture();
    await expect(
      createTrackerIssue(wrongOrg, { ...input, orgId: "other", target: linear }),
    ).rejects.toThrow("not found");
    expect(wrongOrg.fetcher).not.toHaveBeenCalled();
    await expect(
      createTrackerIssue(wrongOrg, { ...input, target: { ...jira, site: "evil.test/@" } }),
    ).rejects.toThrow("site");
    expect(wrongOrg.fetcher).not.toHaveBeenCalled();
  });

  it("does not leak provider response data or treat a failed GraphQL mutation as successful", async () => {
    const deps = fixture();
    deps.fetcher.mockResolvedValue(Response.json({ errors: [{ message: "secret" }] }));
    await expect(createTrackerIssue(deps, { ...input, target: linear })).rejects.toThrow(
      "could not confirm",
    );
    expect(deps.supabase.rpc.mock.calls.some(([name]) => name === "link_key_issue")).toBe(false);
  });
});
