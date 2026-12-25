import { z } from "zod";
import { identityFromRequest } from "@/server/auth/http";
import type { Runner } from "@/server/db/types";
import { BodyTooLarge, readLimitedJson } from "@/server/http/body";
import { id, publication } from "./schema";

const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
const denied = () => json(403, { error: "Organization owner or administrator required" });
const permitted =
  "public.has_org_role($1::uuid,auth.uid(),array['owner','admin']::public.org_role[])";

// PEE-5. Check membership inside the write itself. The generic DB endpoint has no write grants.
// Terminal checkpoints are immutable. Old checkpoints cannot drop previously captured events.
const publish = `
  insert into public.persona_evaluations as old (org_id,run_id,scope,report)
  select $1::uuid,$2,$3::jsonb,$4::jsonb where ${permitted}
  on conflict (org_id,run_id) do update set report=excluded.report,
    updated_at=case when old.report=excluded.report then old.updated_at else now() end
  where old.report=excluded.report or (
    old.report->>'status'='running' and old.scope=excluded.scope
    and excluded.report->'sessions' @> (old.report->'sessions')
    and not exists (select from jsonb_array_elements(old.report->'coverage') row
      where row->>'status'<>'not_attempted' and not (excluded.report->'coverage' @> jsonb_build_array(row)))
    and not exists (select from jsonb_array_elements(old.report->'findings') f
      where not (excluded.report->'findings' @> jsonb_build_array(f - 'severity')))
  )
  returning run_id`;
const list = `select run_id as "runId",updated_at as "updatedAt",report->>'status' as status,
  jsonb_array_length(report->'findings') as "findingCount",jsonb_array_length(report->'coverage') as total,
  jsonb_array_length(jsonb_path_query_array(report,'$.coverage[*] ? (@.status == "completed")')) as completed
  from public.persona_evaluations where org_id=$1 order by created_at desc, run_id desc limit 50`;
// PEE-1, PEE-4. Setup failures can block a goal before the persona takes any action.
const comparable = (alias: "previous" | "current_run") => `
  ${alias}.report->>'status' in ('complete','incomplete') and not exists (
    select from jsonb_array_elements(${alias}.report->'coverage') row
    where row->>'status' not in ('completed','blocked')
       or (row->>'status'='blocked' and not exists (
          select from jsonb_array_elements(${alias}.report->'sessions') session
          where session->>'id'=concat(row->>'persona',':',row->>'goal')
            and jsonb_array_length(session->'result'->'events')>0
       ))
  )`;
const detail = `select current_run.report,
  (select jsonb_build_object('runId',previous.run_id,'findings',
     (select coalesce(jsonb_agg(jsonb_build_object('key',f->'key','observed',f->'observed','expected',f->'expected')), '[]')
      from jsonb_array_elements(previous.report->'findings') f))
    from public.persona_evaluations previous
    where previous.org_id=current_run.org_id and previous.created_at < current_run.created_at
      and previous.scope=current_run.scope
      and ${comparable("previous")} and ${comparable("current_run")}
      and not exists (select from jsonb_array_elements(current_run.scope) flow
        where not (flow ? 'environment' and flow ? 'version'))
    order by previous.created_at desc limit 1) as baseline
  from public.persona_evaluations current_run where org_id=$1 and run_id=$2`;

export async function handleReports(
  request: Request,
  { secret, runner }: { secret: string | undefined; runner: Runner },
) {
  if (request.headers.get("x-lokalize-client") !== "1")
    return json(403, { error: "Missing client header" });
  const user = await identityFromRequest(request, secret);
  if (!user) return json(401, { error: "Sign in required" });
  try {
    if (request.method === "POST") {
      const input = publication.safeParse(await readLimitedJson(request, 4 * 1024 * 1024));
      if (!input.success) return json(400, { error: "Invalid persona report" });
      const { orgId, report } = input.data;
      const scope = report.coverage
        .map(({ persona, goal, role, environment, version }) => ({
          persona,
          goal,
          role,
          environment,
          version,
        }))
        .sort((a, b) => (a.persona + ":" + a.goal).localeCompare(b.persona + ":" + b.goal));
      const [access, rows] = await runner.run({ ...user, role: "service_role" }, [
        { sql: "select " + permitted + " as allowed", params: [orgId] },
        {
          sql: publish,
          params: [orgId, report.runId, JSON.stringify(scope), JSON.stringify(report)],
        },
      ]);
      if (!access?.[0]?.["allowed"]) return denied();
      return rows?.length
        ? json(200, { runId: report.runId, status: report.status })
        : json(409, { error: "Conflicting checkpoint" });
    }
    const query = new URL(request.url).searchParams;
    const orgId = query.get("orgId"),
      runId = query.get("runId");
    if (!z.uuid().safeParse(orgId).success || (runId !== null && !id.safeParse(runId).success))
      return json(400, { error: "Invalid organization or run" });
    const [access, rows] = await runner.run(user, [
      { sql: "select " + permitted + " as allowed", params: [orgId] },
      runId ? { sql: detail, params: [orgId, runId] } : { sql: list, params: [orgId] },
    ]);
    if (!access?.[0]?.["allowed"]) return denied();
    if (!runId) return json(200, { runs: rows });
    return rows?.[0] ? json(200, rows[0]) : json(404, { error: "Unknown run" });
  } catch (error) {
    if (error instanceof BodyTooLarge) return json(413, { error: "Report too large" });
    if ((error as { code?: string }).code === "28000")
      return json(401, { error: "Sign in required" });
    return json(500, { error: "Report service unavailable" });
  }
}
