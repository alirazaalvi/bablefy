import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export async function verify(repo, policy, request = fetch) {
  if (!/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+$/.test(repo) || repo.includes(".."))
    throw Error("Invalid GitHub repository");
  const form = "https://github.com/" + repo + "/security/advisories/new";
  if (!policy.includes("](" + form + ")"))
    throw Error("SECURITY.md must link to the current repository's reporting form");
  const get = (url) =>
    request(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
      headers: { "User-Agent": "Bablefy-reporting-check" },
    });
  const status = await get(
    "https://api.github.com/repos/" + repo + "/private-vulnerability-reporting",
  );
  if (status.status !== 200)
    throw Error(
      "Public reporting status unverified (GitHub HTTP " +
        status.status +
        "). Check repository visibility, name and rate limits.",
    );
  const data = await status.json();
  if (data.enabled !== true)
    throw Error(
      data.enabled === false
        ? "Private reporting is disabled"
        : "Unexpected GitHub reporting status",
    );
  const page = await get(form);
  if (
    page.status === 200 &&
    /report a vulnerability|new security advisory/i.test(await page.text())
  )
    return "Private reporting enabled and form reachable";
  if ([301, 302, 303, 307, 308].includes(page.status) && page.headers.get("location")) {
    const login = new URL(page.headers.get("location"), form);
    if (
      login.origin === "https://github.com" &&
      login.pathname === "/login" &&
      [form, new URL(form).pathname].includes(login.searchParams.get("return_to"))
    )
      return "Private reporting enabled. Form requires GitHub sign-in.";
  }
  throw Error("Reporting form unverified (HTTP " + page.status + ")");
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    console.log(
      await verify(
        process.env.GITHUB_REPOSITORY || "alirazaalvi/bablefy",
        readFileSync("SECURITY.md", "utf8"),
      ),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
