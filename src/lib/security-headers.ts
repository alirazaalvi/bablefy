// Browser hardening headers added to every response the Worker produces. Existing headers are never overridden.

/**
 * The page may load scripts, styles and fonts only from itself (plus Google Fonts), talk only to itself, and be framed
 * only by itself and the Lovable editor preview. Inline scripts stay allowed because server rendering emits them.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self' https://*.lovable.dev https://*.lovable.app https://*.lovableproject.com",
].join("; ");

export function withSecurityHeaders(request: Request, response: Response, csp = false): Response {
  const headers = new Headers(response.headers);
  const set = (k: string, v: string) => {
    if (!headers.has(k)) headers.set(k, v);
  };
  set("x-content-type-options", "nosniff");
  set("referrer-policy", "strict-origin-when-cross-origin");
  set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  if (new URL(request.url).protocol === "https:")
    set("strict-transport-security", "max-age=31536000; includeSubDomains");
  if (csp && (headers.get("content-type") ?? "").includes("text/html"))
    set("content-security-policy", CONTENT_SECURITY_POLICY);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
