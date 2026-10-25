// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  base32Decode,
  base32Encode,
  hotp,
  newRecoveryCodes,
  otpauthUri,
  stepAt,
  verifyTotp,
} from "../totp";

// RFC 4226 / 6238 test secret "12345678901234567890".
const SECRET = base32Encode(new TextEncoder().encode("12345678901234567890"));

describe("totp", () => {
  it("round-trips base32 and matches the RFC 4226 vectors", async () => {
    expect(new TextDecoder().decode(base32Decode(SECRET))).toBe("12345678901234567890");
    const expected = ["755224", "287082", "359152", "969429", "338314", "254676"];
    for (let i = 0; i < expected.length; i++) expect(await hotp(SECRET, i)).toBe(expected[i]);
  });

  it("matches the RFC 6238 vector at T=59 (6 digits of 94287082)", async () => {
    expect(await hotp(SECRET, stepAt(59_000))).toBe("287082");
  });

  it("accepts one step of drift and returns the step, rejects further and malformed codes", async () => {
    const now = 1_700_000_000_000;
    const step = stepAt(now);
    const code = await hotp(SECRET, step);
    expect(await verifyTotp(SECRET, code, now)).toBe(step);
    expect(await verifyTotp(SECRET, ` ${code.slice(0, 3)} ${code.slice(3)} `, now)).toBe(step);
    expect(await verifyTotp(SECRET, code, now + 30_000)).toBe(step);
    expect(await verifyTotp(SECRET, code, now + 90_000)).toBeNull();
    expect(await verifyTotp(SECRET, "12345", now)).toBeNull();
    expect(await verifyTotp(SECRET, "abcdef", now)).toBeNull();
  });

  it("builds an otpauth URI and distinct recovery codes", () => {
    const uri = otpauthUri("ABC", "me@x.com");
    expect(uri).toBe(
      "otpauth://totp/Bablefy%3Ame%40x.com?secret=ABC&issuer=Bablefy&algorithm=SHA1&digits=6&period=30",
    );
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    expect(codes[0]).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{2}$/);
  });
});
