// HS256 JSON Web Tokens on WebCrypto (works in Node and Cloudflare Workers). Access tokens are short-lived and
// stateless; refresh tokens are opaque and tracked in the database (see drizzle/migrations/0013_auth.sql).
const enc = new TextEncoder();
const dec = new TextDecoder();

export const ISSUER = "lokalize";
export const ACCESS_TTL_SECONDS = 15 * 60;

export interface AccessClaims {
  sub: string;
  email: string;
  role: "authenticated";
  sid: string;
  iss: string;
  aud: "authenticated";
  iat: number;
  exp: number;
}

export function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function fromB64url(s: string): Uint8Array {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

const keyFor = (secret: string, usage: KeyUsage) =>
  crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    usage,
  ]);

export async function signJwt(claims: object, secret: string): Promise<string> {
  const head = b64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(enc.encode(JSON.stringify(claims)));
  const sig = await crypto.subtle.sign(
    "HMAC",
    await keyFor(secret, "sign"),
    enc.encode(`${head}.${body}`),
  );
  return `${head}.${body}.${b64url(new Uint8Array(sig))}`;
}

/** Returns the claims of a valid, unexpired token signed with `secret`, or null. */
export async function verifyJwt(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<AccessClaims | null> {
  const parts = token.split(".");
  if (parts.length !== 3 || secret.length < 32) return null;
  try {
    const [head, body, sig] = parts as [string, string, string];
    const header = JSON.parse(dec.decode(fromB64url(head)));
    if (header.alg !== "HS256") return null;
    const ok = await crypto.subtle.verify(
      "HMAC",
      await keyFor(secret, "verify"),
      fromB64url(sig) as BufferSource,
      enc.encode(`${head}.${body}`) as BufferSource,
    );
    if (!ok) return null;
    const c = JSON.parse(dec.decode(fromB64url(body))) as Partial<AccessClaims>;
    if (c.iss !== ISSUER || c.aud !== "authenticated" || c.role !== "authenticated") return null;
    if (typeof c.sub !== "string" || typeof c.exp !== "number" || c.exp <= nowSeconds) return null;
    return c as AccessClaims;
  } catch {
    return null;
  }
}

export async function signAccessToken(
  user: { id: string; email: string },
  sessionId: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<{ token: string; expiresIn: number }> {
  const claims: AccessClaims = {
    sub: user.id,
    email: user.email,
    role: "authenticated",
    sid: sessionId,
    iss: ISSUER,
    aud: "authenticated",
    iat: nowSeconds,
    exp: nowSeconds + ACCESS_TTL_SECONDS,
  };
  return { token: await signJwt(claims, secret), expiresIn: ACCESS_TTL_SECONDS };
}
