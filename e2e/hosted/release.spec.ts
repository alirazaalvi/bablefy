import { test, expect } from "@playwright/test";
import { PASSWORD, createProject, signUpWithOrg, sql, uniqueEmail } from "../support/app";
test("release smoke verifies revision and reads the designated project", async ({
  page,
  baseURL,
}) => {
  const email = uniqueEmail("release");
  await signUpWithOrg(page, email, "Release smoke");
  const name = "smoke-" + Date.now();
  await createProject(page, name, "es");
  const [project] = await sql<{ id: string; org_id: string }>(
    "select id,org_id from projects where name=$1",
    [name],
  );
  const { smoke } = await import(new URL("../../scripts/hosted/release.mjs", import.meta.url).href);
  const fixture = {
    SMOKE_EMAIL: email,
    SMOKE_PASSWORD: PASSWORD,
    SMOKE_ORG: project!.org_id,
    SMOKE_PROJECT: project!.id,
  };
  await smoke(baseURL, "a".repeat(40), fixture);
  await expect(smoke(baseURL, "b".repeat(40), fixture)).rejects.toThrow("revision");
});
