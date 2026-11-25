// Tells the server about errors that happen in the browser, so they reach the same monitoring as server errors.
// Only the error and the page's path are sent: no query string, no form contents, no user details.
const sent = new Set<string>();
const MAX_PER_PAGE_LOAD = 10;

export function reportClientError(error: unknown): void {
  if (typeof window === "undefined") return;
  const e = error instanceof Error ? error : new Error(String(error));
  const key = `${e.name}:${e.message}`;
  if (sent.has(key) || sent.size >= MAX_PER_PAGE_LOAD) return;
  sent.add(key);
  void fetch("/api/public/client-error", {
    method: "POST",
    keepalive: true,
    headers: { "content-type": "application/json", "x-lokalize-client": "1" },
    body: JSON.stringify({
      name: e.name.slice(0, 100),
      message: e.message.slice(0, 1000),
      stack: (e.stack ?? "").slice(0, 6000),
      path: window.location.pathname,
    }),
  }).catch(() => {
    // Offline or blocked: there is nowhere better to report it.
  });
}

/** Errors nothing else caught. Returns the function that stops listening. */
export function watchBrowserErrors(): () => void {
  const onError = (event: ErrorEvent) => reportClientError(event.error ?? event.message);
  const onRejection = (event: PromiseRejectionEvent) => reportClientError(event.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}
