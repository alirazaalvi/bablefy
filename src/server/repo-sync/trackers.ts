import { Buffer } from "node:buffer";
import { jiraSite, type TrackerIssueInput } from "@/lib/projects/tracker-issue";
import type { UserClient } from "./issues";

type Target = TrackerIssueInput["target"];

function linearIssueUrl(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 500) return null;
  try {
    const url = new URL(raw);
    if (
      url.origin === "https://linear.app" &&
      !url.username &&
      !url.password &&
      /^\/[\w-]+\/issue\/[\w-]+(?:\/|$)/.test(url.pathname)
    )
      return url.href;
  } catch {
    // Invalid provider response.
  }
  return null;
}

async function submit(target: Target, title: string, lines: string[], fetcher: typeof fetch) {
  const jira = target.provider === "jira" ? target : null;
  if (jira && !jiraSite.test(jira.site)) throw new Error("Enter a Jira Cloud site name.");
  const origin = jira ? `https://${jira.site}.atlassian.net` : "https://api.linear.app";
  const path = jira ? "/rest/api/3/issue" : "/graphql";
  const body =
    target.provider === "jira"
      ? {
          fields: {
            project: { key: target.projectKey },
            issuetype: { id: target.issueTypeId },
            summary: title,
            description: {
              type: "doc",
              version: 1,
              content: lines.filter(Boolean).map((text) => ({
                type: "paragraph",
                content: [{ type: "text", text }],
              })),
            },
          },
        }
      : {
          query:
            "mutation CreateIssue($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { url } } }",
          variables: { input: { teamId: target.teamId, title, description: lines.join("\n") } },
        };
  const unknownOutcome =
    "The tracker could not confirm issue creation. Check the tracker before retrying.";
  let response: Response;
  try {
    response = await fetcher(origin + path, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        authorization: jira
          ? "Basic " + Buffer.from(jira.email + ":" + jira.token, "utf8").toString("base64")
          : target.token,
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(unknownOutcome);
  }
  if (response.status === 401 || response.status === 403)
    throw new Error("The tracker rejected your credential or issue creation permission.");
  if (response.status === 400 || response.status === 422)
    throw new Error(
      "The tracker rejected the issue fields. Check the team or project and issue type.",
    );
  if (!response.ok) throw new Error(unknownOutcome);

  const result = await response.json().catch(() => null);
  if (jira) {
    if (typeof result?.key === "string" && /^[A-Z][A-Z0-9_]{0,39}-\d{1,20}$/.test(result.key))
      return origin + "/browse/" + result.key;
  } else if (result?.data?.issueCreate?.success === true) {
    // Recover the URL when the mutation succeeded alongside a GraphQL warning.
    const url = linearIssueUrl(result.data.issueCreate.issue?.url);
    if (url) return url;
  }
  throw new Error(unknownOutcome);
}

export async function createTrackerIssue(
  { supabase, fetcher = fetch }: { supabase: UserClient; fetcher?: typeof fetch },
  input: TrackerIssueInput,
): Promise<{ url: string; linked: boolean }> {
  const { data: key } = await supabase
    .from("keys")
    .select("name, org_id, project_id")
    .eq("id", input.keyId)
    .maybeSingle();
  if (!key || key["org_id"] !== input.orgId)
    throw new Error("String not found in this organization.");
  const allowed = await supabase.rpc("require_permission", {
    _org: input.orgId,
    _perm: "translations.edit",
  });
  if (allowed.error) throw new Error("Permission to edit translations is required.");
  const { data: project } = await supabase
    .from("projects")
    .select("org_id, archived_at")
    .eq("id", key["project_id"])
    .maybeSingle();
  if (!project || project["org_id"] !== input.orgId || project["archived_at"])
    throw new Error("Choose a string in an active project.");

  const title = `Translation question: ${key["name"]}`.slice(0, 200);
  const lines = [
    `String: ${key["name"]}${input.locale ? ` (${input.locale})` : ""}`,
    "",
    ...(input.note?.trim().split(/\r?\n/) ?? []),
    "",
    "Created from Bablefy.",
  ];
  const url = await submit(input.target, title, lines, fetcher);
  try {
    const linked = await supabase.rpc("link_key_issue", {
      _key: input.keyId,
      _url: url,
      _title: title,
    });
    return { url, linked: !linked.error };
  } catch {
    return { url, linked: false };
  }
}
