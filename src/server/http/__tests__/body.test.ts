// @vitest-environment node
import { describe, expect, it } from "vitest";
import { BodyTooLarge, readLimitedJson, readLimitedText } from "../body";

const post = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request("https://x.test/", { method: "POST", body, headers });
const streamed = (stream: ReadableStream) =>
  new Request("https://x.test/", { method: "POST", body: stream, duplex: "half" } as RequestInit);

describe("readLimitedText", () => {
  it("reads bodies within the limit, including multibyte text split across chunks", async () => {
    expect(await readLimitedText(post("héllo ✓"), 100)).toBe("héllo ✓");
    expect(await readLimitedText(new Request("https://x.test/"), 10)).toBe("");
    const bytes = new TextEncoder().encode("✓✓✓");
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(bytes.slice(0, 2));
        c.enqueue(bytes.slice(2));
        c.close();
      },
    });
    expect(await readLimitedText(streamed(stream), 100)).toBe("✓✓✓");
  });
  it("refuses a declared length over the limit without reading", async () => {
    await expect(
      readLimitedText(post("x", { "content-length": "999" }), 10),
    ).rejects.toBeInstanceOf(BodyTooLarge);
  });
  it("cuts off a streamed body that passes the limit even without a length", async () => {
    let pulled = 0;
    const stream = new ReadableStream({
      pull(c) {
        pulled++;
        c.enqueue(new Uint8Array(1024));
        if (pulled > 1000) c.close();
      },
    });
    await expect(readLimitedText(streamed(stream), 4096)).rejects.toBeInstanceOf(BodyTooLarge);
    expect(pulled).toBeLessThan(20);
  });
  it("returns null for JSON it cannot parse", async () => {
    expect(await readLimitedJson(post("{bad"), 100)).toBeNull();
    expect(await readLimitedJson(post('{"a":1}'), 100)).toEqual({ a: 1 });
  });
});
