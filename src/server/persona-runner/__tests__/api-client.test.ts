// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { connectInspectionClient } from "../../../../e2e/personas/api-client";

describe("authenticated persona inspection client", () => {
  it("uses the signed-in user and checks all external-effect sources", async () => {
    const calls: {url:string; init:RequestInit}[] = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?:RequestInit) => {
      calls.push({url:String(url),init:init ?? {}});
      if (String(url).endsWith("/api/auth/signin")) return Response.json({access_token:"secret-token",user:{id:"owner"}});
      if (String(url).endsWith("/api/public/v1/orgs")) return Response.json({organizations:[{id:"org"}]});
      if (String(url).endsWith("/members")) return Response.json({members:[{user_id:"owner",role:"owner"}]});
      return Response.json({data:[],error:null});
    }) as typeof fetch;
    const client = await connectInspectionClient("https://app.example","owner@example.test","secret-password",fetcher);
    expect(client.userId).toBe("owner");
    expect(await client.organizations()).toEqual([{id:"org"}]);
    expect(await client.members("org")).toEqual([{user_id:"owner",role:"owner"}]);
    expect(await client.activeConnections("org")).toBe(false);
    const tables = calls.filter((call)=>call.url.endsWith("/api/db")).map((call)=>JSON.parse(String(call.init.body)).table);
    expect(tables).toEqual(expect.arrayContaining(["webhooks","webhook_deliveries","repo_sync_configs","workflow_triggers","project_ai_settings","jobs"]));
    expect(JSON.stringify(client)).not.toContain("secret-token");
    expect(JSON.stringify(client)).not.toContain("secret-password");
  });
  it("fails closed when the owner cannot inspect integration state", async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => String(url).endsWith("/api/auth/signin") ? Response.json({access_token:"secret",user:{id:"owner"}}) : Response.json({data:null,error:{message:"forbidden"}})) as typeof fetch;
    const client = await connectInspectionClient("https://app.example","owner@example.test","password",fetcher);
    await expect(client.activeConnections("org")).rejects.toThrow(/inspect/i);
  });
});

it("does not send credentials to an insecure remote origin", async () => {
  const fetcher = vi.fn() as unknown as typeof fetch;
  await expect(connectInspectionClient("http://app.example","person@example.test","secret",fetcher)).rejects.toThrow(/origin/i);
  expect(fetcher).not.toHaveBeenCalled();
});
