// The browser's side of screenshot storage, in the shape of the supabase-js calls the app makes. See
// src/server/assets/http.ts; without a configured bucket every call fails with the server's message.
type Failure = { message: string };

export function createHttpStorage(token: () => Promise<string | null | undefined>) {
  const call = async (method: string, query: string, init: RequestInit = {}) => {
    const t = await token();
    const res = await fetch(`/api/assets${query}`, {
      ...init,
      method,
      credentials: "same-origin",
      headers: {
        "x-lokalize-client": "1",
        ...(init.headers as Record<string, string> | undefined),
        ...(t ? { authorization: `Bearer ${t}` } : {}),
      },
    });
    const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
    const error: Failure | null = res.ok
      ? null
      : { message: (body as { error?: string }).error ?? `Request failed (${res.status})` };
    return { body: body as Record<string, unknown>, error };
  };
  const at = (path: string) => `?path=${encodeURIComponent(path)}`;
  return {
    from: (_bucket?: string) => ({
      async upload(path: string, file: Blob, options: { contentType?: string } = {}) {
        const r = await call("PUT", at(path), {
          body: file,
          headers: { "content-type": options.contentType ?? file.type },
        });
        return { data: r.error ? null : { path }, error: r.error };
      },
      async remove(paths: string[]) {
        let error: Failure | null = null;
        for (const p of paths) error = (await call("DELETE", at(p))).error ?? error;
        return { data: error ? null : [], error };
      },
      async createSignedUrl(path: string, _seconds?: number) {
        const r = await call("POST", "", {
          body: JSON.stringify({ paths: [path] }),
          headers: { "content-type": "application/json" },
        });
        const url = (r.body["urls"] as Record<string, string> | undefined)?.[path];
        return url
          ? { data: { signedUrl: url }, error: null }
          : { data: null, error: r.error ?? { message: "Not found" } };
      },
    }),
  };
}
