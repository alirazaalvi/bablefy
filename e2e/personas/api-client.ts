import type { EvaluationReport } from "../../src/server/persona-runner/evaluation";
import { z } from "zod";
import type { InspectionClient } from "./inspection";

type ConnectedClient = InspectionClient & {
  platformAdmin: boolean | undefined;
  publish(orgId: string, report: EvaluationReport): Promise<void>;
};
const sessionSchema = z.object({
  access_token: z.string().min(1),
  user: z.object({ id: z.string().min(1), is_platform_admin: z.boolean().optional() }),
});
const organizationsSchema = z.object({
  organizations: z.array(z.object({ id: z.string().min(1) })),
});
const membersSchema = z.object({
  members: z.array(z.object({ user_id: z.string().min(1), role: z.string().min(1) })),
});
const rowsSchema = z.object({
  data: z.array(z.unknown()).nullable(),
  error: z.unknown().nullable(),
});

/** Signs in as a persona or designated owner. Credentials and access tokens stay in this closure. */
export async function connectInspectionClient(
  origin: string,
  email: string,
  password: string,
  fetcher: typeof fetch = fetch,
): Promise<ConnectedClient> {
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    url.username ||
    url.password ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    throw new Error("Invalid target origin");
  const call = async (path: string, init: RequestInit) => {
    try {
      const response = await fetcher(new URL(path, origin), {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error();
      return await response.json();
    } catch {
      throw new Error("Could not inspect the test organization");
    }
  };
  const signedIn = sessionSchema.parse(
    await call("/api/auth/signin", {
      method: "POST",
      headers: { "content-type": "application/json", "x-lokalize-client": "1" },
      body: JSON.stringify({ email, password }),
    }),
  );
  const headers = {
    authorization: `Bearer ${signedIn.access_token}`,
    "content-type": "application/json",
    "x-lokalize-client": "1",
  };
  const hasRows = async (
    orgId: string,
    table: string,
    column: string,
    value: string | boolean,
    selected = "id",
  ) => {
    const result = rowsSchema.parse(
      await call("/api/db", {
        method: "POST",
        headers,
        body: JSON.stringify({
          kind: "query",
          table,
          op: "select",
          select: selected,
          filters: [
            { col: "org_id", op: "eq", val: orgId },
            { col: column, op: "eq", val: value },
          ],
          limit: 1,
        }),
      }),
    );
    if (result.error || !result.data) throw new Error("Could not inspect integration state");
    return result.data.length > 0;
  };
  const client: ConnectedClient = {
    userId: signedIn.user.id,
    platformAdmin: signedIn.user.is_platform_admin,
    async publish(orgId, report) {
      const orgs = await client.organizations();
      if (orgs.length !== 1 || orgs[0]?.id !== orgId)
        throw new Error("Publication target mismatch");
      const member = (await client.members(orgId)).find((item) => item.user_id === client.userId);
      if (
        !member ||
        !["owner", "admin"].includes(member.role) ||
        (await client.activeConnections(orgId))
      )
        throw new Error("Publication verification failed");
      const body = JSON.stringify({ orgId, report });
      if (new TextEncoder().encode(body).length > 4 * 1024 * 1024)
        throw new Error("Report exceeds 4 MiB");
      await call("/api/persona-reports", { method: "POST", headers, body });
    },
    organizations: async () =>
      organizationsSchema.parse(await call("/api/public/v1/orgs", { method: "GET", headers }))
        .organizations,
    members: async (orgId) =>
      membersSchema.parse(
        await call(`/api/public/v1/orgs/${encodeURIComponent(orgId)}/members`, {
          method: "GET",
          headers,
        }),
      ).members,
    activeConnections: async (orgId) => {
      const active = await Promise.all([
        hasRows(orgId, "webhooks", "enabled", true),
        hasRows(orgId, "webhook_deliveries", "status", "pending"),
        hasRows(orgId, "repo_sync_configs", "status", "connected", "project_id"),
        hasRows(orgId, "workflow_triggers", "enabled", true),
        hasRows(orgId, "project_ai_settings", "auto_translate", true, "project_id"),
        hasRows(orgId, "project_ai_settings", "auto_review", true, "project_id"),
        hasRows(orgId, "jobs", "status", "queued"),
        hasRows(orgId, "jobs", "status", "running"),
      ]);
      return active.some(Boolean);
    },
  };
  return client;
}
