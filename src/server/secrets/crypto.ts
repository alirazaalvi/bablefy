// Application-level encryption for third-party secrets (repository tokens, provider keys, webhook secrets).
// AES-256-GCM via Web Crypto so it runs on Node and on edge runtimes. The key comes from APP_ENCRYPTION_KEY (base64, 32 bytes).

const enc = new TextEncoder();
const dec = new TextDecoder();

const toB64 = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function importKey(keyB64: string | undefined) {
  if (!keyB64) throw new Error("APP_ENCRYPTION_KEY is not configured");
  const raw = fromB64(keyB64);
  if (raw.length !== 32) throw new Error("APP_ENCRYPTION_KEY must be 32 bytes, base64 encoded");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

const envKey = () =>
  typeof process !== "undefined" ? process.env["APP_ENCRYPTION_KEY"] : undefined;

/** Returns `v1.<iv>.<ciphertext>` (base64). Never log or return the plaintext to clients. */
export async function encryptSecret(
  plaintext: string,
  keyB64: string | undefined = envKey(),
): Promise<string> {
  const key = await importKey(keyB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(plaintext));
  return `v1.${toB64(iv)}.${toB64(ct)}`;
}

export async function decryptSecret(
  ciphertext: string,
  keyB64: string | undefined = envKey(),
): Promise<string> {
  const [version, iv, ct] = ciphertext.split(".");
  if (version !== "v1" || !iv || !ct) throw new Error("Unsupported secret format");
  const key = await importKey(keyB64);
  try {
    return dec.decode(
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv) }, key, fromB64(ct)),
    );
  } catch {
    throw new Error("Could not decrypt secret (wrong key or corrupted value)");
  }
}

/** The masked suffix shown in settings instead of the secret itself. */
export const last4 = (secret: string) => secret.slice(-4);
