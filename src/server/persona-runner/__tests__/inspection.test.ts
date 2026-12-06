// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { inspectIdentity, type InspectionClient } from "../../../../e2e/personas/inspection";
import { verifyTarget, type Target } from "../target";

describe("test organization inspection", () => {
  const target: Target = {kind:"live",origin:"https://app.example",orgId:"org",userId:"translator",role:"translator"};
  const members = [{user_id:"owner",role:"owner"},{user_id:"translator",role:"translator"}];
  const client = (userId = "translator"): InspectionClient => ({userId,organizations:vi.fn().mockResolvedValue([{id:"org"}]),members:vi.fn().mockResolvedValue(members),activeConnections:vi.fn().mockResolvedValue(false)});
  it("verifies the persona membership using a separate owner to inspect integration state", async () => {
    const actor = client();
    const auditor = client("owner");
    const result = await inspectIdentity(target, actor, auditor, async()=>"org");
    expect(verifyTarget(target,result)).toBe(true);
    expect(auditor.activeConnections).toHaveBeenCalledWith("org");
  });
  it("refuses an enabled integration and an auditor who is not an owner", async () => {
    const actor = client();
    const auditor = client("owner");
    vi.mocked(auditor.activeConnections).mockResolvedValue(true);
    expect(verifyTarget(target,await inspectIdentity(target,actor,auditor,async()=>"org"))).toBe(false);
    vi.mocked(auditor.activeConnections).mockResolvedValue(false);
    const nonOwner = client("translator");
    expect(verifyTarget(target,await inspectIdentity(target,actor,nonOwner,async()=>"org"))).toBe(false);
  });
  it("fails closed when the owner cannot inspect integration state", async () => {
    const actor = client();
    const auditor = client("owner");
    vi.mocked(auditor.activeConnections).mockRejectedValue(new Error("unavailable"));
    const result = await inspectIdentity(target,actor,auditor,async()=>"org");
    expect(verifyTarget(target,result)).toBe(false);
  });
});
