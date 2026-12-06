// @vitest-environment node
import { expect, it, vi } from "vitest";
import { runOnce } from "../../../scripts/self-host/scheduler.mjs";

it("calls only the configured installation with the scheduler bearer secret", async () => {
  const fetcher = vi.fn(async (_request: Request) => new Response("ok"));
  const result = await runOnce({ origin: "http://app:3000", secret: "cron-test", fetcher });
  expect(result).toHaveLength(9);
  expect(fetcher).toHaveBeenCalledTimes(9);
  for (const [request] of fetcher.mock.calls) {
    expect(new URL(request.url).origin).toBe("http://app:3000");
    expect(request.headers.get("authorization")).toBe("Bearer cron-test");
  }
});
