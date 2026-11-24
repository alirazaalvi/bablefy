// @vitest-environment node
import { describe, expect, it } from "vitest";
import { etagOf, ifNoneMatchHit } from "../etag";

describe("conditional requests", () => {
  it("makes a stable strong validator from the body", async () => {
    const a = await etagOf('{"a":1}');
    expect(a).toMatch(/^"[a-f0-9]{32}"$/);
    expect(await etagOf('{"a":1}')).toBe(a);
    expect(await etagOf('{"a":2}')).not.toBe(a);
  });

  it("compares If-None-Match the way RFC 9110 says", () => {
    const tag = '"abc123"';
    expect(ifNoneMatchHit(tag, tag)).toBe(true);
    expect(ifNoneMatchHit(`W/${tag}`, tag)).toBe(true); // weak comparison
    expect(ifNoneMatchHit(`"x", ${tag} , "y"`, tag)).toBe(true); // a list
    expect(ifNoneMatchHit("*", tag)).toBe(true);
    expect(ifNoneMatchHit('"other"', tag)).toBe(false);
    expect(ifNoneMatchHit("", tag)).toBe(false);
    expect(ifNoneMatchHit(null, tag)).toBe(false);
    expect(ifNoneMatchHit('"abc1234"', tag)).toBe(false); // not a prefix match
  });
});
