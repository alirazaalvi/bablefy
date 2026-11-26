// Data client for the browser and server rendering. It keeps the supabase-js call surface, but talks to this app's
// own endpoints because the database is plain Postgres with no PostgREST, GoTrue or Storage service:
//   /api/db    – queries compiled to SQL on the server and run under the signed-in user's database role (RLS applies)
//   /api/auth  – JWT access tokens (kept in memory) and rotating refresh tokens (HttpOnly cookie)
import type { SupabaseClient } from "@supabase/supabase-js";
import { createDbClient, type Transport } from "@/lib/db/client";
import { createHttpStorage } from "@/lib/db/storage";
import { createAuthApi } from "@/lib/auth/supabase-auth";
import { createTokenClient, type Post } from "@/lib/auth/token-client";
import type { Database } from "./types";

const JSON_HEADERS = { "content-type": "application/json", "x-lokalize-client": "1" };

const browserPost: Post = async (path, body, accessToken) => {
  const res = await fetch(path, {
    method: "POST",
    headers: {
      ...JSON_HEADERS,
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(body),
    credentials: "same-origin",
  });
  return {
    status: res.status,
    body: (await res.json().catch(() => ({}))) as Record<string, unknown>,
  };
};
// Server rendering has no browser session: it never signs anyone in and never reaches the database.
const ssrPost: Post = async () => ({
  status: 401,
  body: { error: "Not signed in", code: "not_authenticated" },
});

const tokens = createTokenClient(import.meta.env.SSR ? ssrPost : browserPost);
export const authTokens = tokens;

const transport: Transport = async (req) => {
  const send = async () => {
    const token = await tokens.accessToken();
    return fetch("/api/db", {
      method: "POST",
      headers: { ...JSON_HEADERS, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(req),
      credentials: "same-origin",
    });
  };
  if (import.meta.env.SSR)
    return { data: null, error: { message: "Not signed in", code: "PGRST301" } };
  let res = await send();
  if (res.status === 401) {
    // The access token expired mid-flight (or was revoked): rotate once and retry.
    await tokens.refresh();
    res = await send();
  }
  if (res.status === 401)
    return {
      data: null,
      error: { message: "Your session has expired. Sign in again.", code: "PGRST301" },
    };
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
};

let client: ReturnType<typeof createDbClient> | undefined;
// Import the client like this:
// import { supabase } from "@/integrations/supabase/client";
export const supabase = new Proxy({} as SupabaseClient<Database>, {
  get(_, prop) {
    client ??= createDbClient(
      transport,
      createAuthApi(tokens),
      createHttpStorage(() => tokens.accessToken()),
    );
    return Reflect.get(client, prop);
  },
});
