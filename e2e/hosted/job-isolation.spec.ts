import { expect, test } from "@playwright/test";
import { accessToken, signUpWithOrg, sql, uniqueEmail } from "../support/app";

test("another organization's job cannot be read, changed, or enqueued", async ({
  page,
  browser,
  request,
}) => {
  const emailA = uniqueEmail("jobs-a");
  await signUpWithOrg(page, emailA, `Jobs A ${Date.now()}`);
  const tokenA = await accessToken(request, emailA);
  const orgResponse = await request.get("/api/public/v1/orgs", {
    headers: { authorization: `Bearer ${tokenA}` },
  });
  const org = (await orgResponse.json()).organizations[0].id as string;
  const [job] = await sql<{ id: string }>(
    "insert into public.jobs(org_id,kind,payload) values ($1,'export',$2::jsonb) returning id",
    [org, JSON.stringify({ marker: "private-job" })],
  );
  const context = await browser.newContext();
  const other = await context.newPage();
  const emailB = uniqueEmail("jobs-b");
  await signUpWithOrg(other, emailB, `Jobs B ${Date.now()}`);
  const tokenB = await accessToken(request, emailB);
  const headers = {
    authorization: `Bearer ${tokenB}`,
    "content-type": "application/json",
    "x-lokalize-client": "1",
  };
  const call = (data: object) => request.post("/api/db", { headers, data });
  const filters = [{ col: "id", op: "eq", val: job!.id }];
  const read = await call({
    kind: "query",
    table: "jobs",
    op: "select",
    select: "id,payload",
    filters,
  });
  expect(JSON.stringify(await read.json())).not.toContain("private-job");
  const write = await call({
    kind: "query",
    table: "jobs",
    op: "update",
    payload: { status: "canceled" },
    filters,
    returning: true,
  });
  expect(write.ok() ? ((await write.json()).data ?? []) : []).toEqual([]);
  const enqueue = await call({
    kind: "rpc",
    name: "enqueue_job",
    args: { _org: org, _project: null, _kind: "export", _payload: {} },
  });
  const result = await enqueue.json();
  expect(enqueue.ok() && !result.error).toBe(false);
  const [unchanged] = await sql<{ status: string }>("select status from public.jobs where id=$1", [
    job!.id,
  ]);
  expect(unchanged?.status).toBe("queued");
  await context.close();
});
