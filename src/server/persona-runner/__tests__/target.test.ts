import { describe, expect, it } from "vitest";
import { verifyTarget, type Target, type Identity } from "../target";

describe("persona target isolation", () => {
  const target: Target = {kind:"live",origin:"https://app.example",orgId:"test-org",userId:"user",role:"translator"};
  const identity: Identity = {origin:"https://app.example",activeOrgId:"test-org",userId:"user",memberships:[{orgId:"test-org",role:"translator"}],isolated:true};
  it("accepts a verified test account in the designated organization", () => {
    expect(verifyTarget(target, identity)).toBe(true);
  });
  it("rejects switched organizations, identities, roles, origins and additional memberships", () => {
    expect(verifyTarget(target, {...identity,activeOrgId:"other"})).toBe(false);
    expect(verifyTarget(target, {...identity,userId:"other"})).toBe(false);
    expect(verifyTarget(target, {...identity,origin:"https://other.example"})).toBe(false);
    expect(verifyTarget(target, {...identity,memberships:[{orgId:"test-org",role:"owner"}]})).toBe(false);
    expect(verifyTarget(target, {...identity,memberships:[...identity.memberships,{orgId:"other",role:"owner"}]})).toBe(false);
  });
  it("refuses remote writes when external effects have not been isolated", () => {
    expect(verifyTarget(target, {...identity,isolated:false})).toBe(false);
  });
  it("requires HTTPS for remote targets and loopback addresses for local targets", () => {
    expect(verifyTarget({...target,origin:"http://app.example"}, {...identity,origin:"http://app.example"})).toBe(false);
    expect(verifyTarget({...target,kind:"local"}, identity)).toBe(false);
    expect(verifyTarget({...target,kind:"local",origin:"http://127.0.0.1:5199"}, {...identity,origin:"http://127.0.0.1:5199"})).toBe(true);
  });
});
