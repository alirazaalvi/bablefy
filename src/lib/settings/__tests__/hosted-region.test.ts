import { describe, expect, it } from "vitest";
import { storageLocationHint } from "@/lib/hosted-readiness/location";

describe("storage location disclosure", () => {
  it("distinguishes an operator-reported location from a residency promise", () => {
    expect(storageLocationHint({ verified: true, location: "EU (Frankfurt)" })).toContain(
      "EU (Frankfurt)",
    );
    expect(storageLocationHint({ verified: true, location: "EU (Frankfurt)" })).toContain(
      "not a residency guarantee",
    );
  });
  it("does not invent a location while it is missing or unverified", () => {
    expect(storageLocationHint()).toContain("unavailable");
    expect(storageLocationHint({ verified: false, location: "United States" })).toContain(
      "unavailable",
    );
  });
});
