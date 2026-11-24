// Conditional requests (RFC 9110 section 13): strong validators from the body, and the If-None-Match comparison that
// lets a client or CDN keep a copy and ask "has this changed?" instead of downloading it again.

/** Strong ETag from the body (SHA-256, first 16 bytes). */
export async function etagOf(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return `"${Array.from(d.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("")}"`;
}

const opaque = (tag: string) => tag.trim().replace(/^W\//, "");

/**
 * True when an If-None-Match header says the client already has this representation. Handles `*`, a list of tags, and
 * weak validators (`W/"..."`), which GET revalidation compares weakly.
 */
export function ifNoneMatchHit(header: string | null | undefined, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === "*") return true;
  const want = opaque(etag);
  return header.split(",").some((t) => t.trim() !== "" && opaque(t) === want);
}
