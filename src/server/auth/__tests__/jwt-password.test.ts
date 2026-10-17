// @vitest-environment node
import { describe, expect, it } from "vitest";
import { signJwt, signAccessToken, verifyJwt, b64url, ACCESS_TTL_SECONDS } from "../jwt";
import { hashPassword, verifyPassword } from "../password";

const SECRET = "x".repeat(40);
const user = { id: "11111111-1111-4111-8111-111111111111", email: "a@b.co" };

describe("access tokens", () => {
  it("round-trips claims and expires after the TTL", async () => {
    const { token, expiresIn } = await signAccessToken(user, "sid-1", SECRET, 1000);
    expect(expiresIn).toBe(ACCESS_TTL_SECONDS);
    expect(await verifyJwt(token, SECRET, 1001)).toMatchObject({
      sub: user.id,
      email: user.email,
      sid: "sid-1",
      role: "authenticated",
    });
    expect(await verifyJwt(token, SECRET, 1000 + ACCESS_TTL_SECONDS)).toBeNull();
  });

  it("rejects wrong secrets, tampering, other algorithms and malformed input", async () => {
    const { token } = await signAccessToken(user, "s", SECRET, 1000);
    expect(await verifyJwt(token, "y".repeat(40), 1001)).toBeNull();
    const [h, p, s] = token.split(".") as [string, string, string];
    const forged = b64url(
      new TextEncoder().encode(
        JSON.stringify({
          ...JSON.parse(atob(p.replace(/-/g, "+").replace(/_/g, "/"))),
          sub: "other",
        }),
      ),
    );
    expect(await verifyJwt(`${h}.${forged}.${s}`, SECRET, 1001)).toBeNull();
    const none = `${b64url(new TextEncoder().encode('{"alg":"none"}'))}.${p}.`;
    expect(await verifyJwt(none, SECRET, 1001)).toBeNull();
    expect(await verifyJwt("a.b", SECRET)).toBeNull();
    expect(await verifyJwt(token, "short", 1001)).toBeNull();
  });

  it("rejects tokens with the wrong issuer, audience or role", async () => {
    const base = {
      sub: "u",
      exp: 2000,
      iat: 1,
      role: "authenticated",
      aud: "authenticated",
      iss: "lokalize",
    };
    expect(await verifyJwt(await signJwt(base, SECRET), SECRET, 1000)).not.toBeNull();
    for (const bad of [{ iss: "x" }, { aud: "anon" }, { role: "service_role" }]) {
      expect(await verifyJwt(await signJwt({ ...base, ...bad }, SECRET), SECRET, 1000)).toBeNull();
    }
  });
});

describe("password hashing", () => {
  it("verifies the right password only and salts every hash", async () => {
    const a = await hashPassword("correct horse");
    const b = await hashPassword("correct horse");
    expect(a).not.toBe(b);
    expect(a.startsWith("pbkdf2$sha256$100000$")).toBe(true);
    expect(await verifyPassword("correct horse", a)).toBe(true);
    expect(await verifyPassword("wrong horse", a)).toBe(false);
  });
  it("rejects malformed or over-costly stored hashes", async () => {
    expect(await verifyPassword("x", "plain")).toBe(false);
    expect(await verifyPassword("x", "pbkdf2$sha256$999999999$AAAA$AAAA")).toBe(false);
  });
});
