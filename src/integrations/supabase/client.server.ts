// Server-side data client acting as the service role (bypasses RLS). Server functions and server routes only.
// Same call surface as supabase-js, executed directly against Postgres (DATABASE_URL).
import type { SupabaseClient } from "@supabase/supabase-js";
import { createDbClient } from "@/lib/db/client";
import { getDatabase, defaultIdentity } from "@/server/db/instance";
import type { Database } from "./types";

export function createServiceClient() {
  return createDbClient(async (req) => {
    if (req.kind === "session") {
      const who = defaultIdentity();
      return { data: { id: who.sub, email: who.email }, error: null };
    }
    return getDatabase().execute({ role: "service_role" }, req);
  });
}

let admin: ReturnType<typeof createServiceClient> | undefined;
export const supabaseAdmin = new Proxy({} as SupabaseClient<Database>, {
  get(_, prop) {
    admin ??= createServiceClient();
    return Reflect.get(admin, prop);
  },
});
