import { describe, expect, it } from "vitest";
import { initials, relativeTime } from "@/lib/team/format";

describe("team formatting", () => {
  const now = Date.parse("2026-10-15T12:00:00Z");
  const ago = (s: number) => new Date(now - s * 1000).toISOString();
  it("formats last-active times", () => {
    expect(relativeTime(null, now)).toBe("Never");
    expect(relativeTime(ago(10), now)).toBe("just now");
    expect(relativeTime(ago(5 * 60), now)).toBe("5m ago");
    expect(relativeTime(ago(3 * 3600), now)).toBe("3h ago");
    expect(relativeTime(ago(2 * 86400), now)).toBe("2d ago");
  });
  it("formats future expiries", () => {
    expect(relativeTime(ago(-(7 * 86400)), now)).toBe("in 7d");
    expect(relativeTime(ago(-(2 * 3600)), now)).toBe("in 2h");
    expect(relativeTime(ago(-30), now)).toBe("in 1m");
  });
  it("derives initials", () => {
    expect(initials("Maria Santos")).toBe("MS");
    expect(initials("maria@x.dev")).toBe("MX");
    expect(initials("")).toBe("?");
  });
});
