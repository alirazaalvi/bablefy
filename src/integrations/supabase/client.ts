// Data client for the browser and server rendering. It keeps the supabase-js call surface, but talks to this app's
// own /api/db endpoint (compiled to SQL on the server) because the database is plain Postgres with no PostgREST,
// Auth or Storage service. Authentication is disabled for now: the client reports one fixed owner session.
import type { SupabaseClient } from "@supabase/supabase-js";
import { createDbClient, type Transport } from "@/lib/db/client";
import type { Database } from "./types";

const browserTransport: Transport = async (req) => {
  const res = await fetch("/api/db", {
    method: "POST",
    headers: { "content-type": "application/json", "x-lokalize-client": "1" },
    body: JSON.stringify(req),
  });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
};

// During server rendering there is no browser origin to call, so run the same requests in-process.
const serverTransport: Transport = async (req) => {
  const { getDatabase, defaultIdentity } = await import("@/server/db/instance");
  const who = defaultIdentity();
  if (req.kind === "session") return { data: { id: who.sub, email: who.email }, error: null };
  return getDatabase().execute(who, req);
};

let client: ReturnType<typeof createDbClient> | undefined;
// Import the client like this:
// import { supabase } from "@/integrations/supabase/client";
export const supabase = new Proxy({} as SupabaseClient<Database>, {
  get(_, prop) {
    client ??= createDbClient(import.meta.env.SSR ? serverTransport : browserTransport);
    return Reflect.get(client, prop);
  },
});
