// @vitest-environment node
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, last4 } from "@/server/secrets/crypto";

const KEY = Buffer.alloc(32, 7).toString("base64");

// Supports AIW-1 / PRJ-7: secrets are encrypted at rest and never returned in plaintext.
describe("secret encryption", () => {
  it("round-trips and never stores the plaintext", async () => {
    const ct = await encryptSecret("ghp_supersecrettoken", KEY);
    expect(ct.startsWith("v1.")).toBe(true);
    expect(ct).not.toContain("supersecret");
    expect(await decryptSecret(ct, KEY)).toBe("ghp_supersecrettoken");
  });

  it("uses a fresh IV for every encryption", async () => {
    expect(await encryptSecret("same", KEY)).not.toBe(await encryptSecret("same", KEY));
  });

  it("fails clearly with the wrong key, a corrupt value, or a missing key", async () => {
    const ct = await encryptSecret("x", KEY);
    await expect(decryptSecret(ct, Buffer.alloc(32, 9).toString("base64"))).rejects.toThrow(
      /decrypt/,
    );
    await expect(decryptSecret("garbage", KEY)).rejects.toThrow(/format/);
    await expect(encryptSecret("x", undefined)).rejects.toThrow(/not configured/);
    await expect(encryptSecret("x", Buffer.alloc(8).toString("base64"))).rejects.toThrow(
      /32 bytes/,
    );
  });

  it("masks to the last four characters", () => {
    expect(last4("sk-abcdef1234")).toBe("1234");
  });
});
