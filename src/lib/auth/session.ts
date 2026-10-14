import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/** Ends the session and drops every cached tenant row (AUTH-6). */
export async function signOutEverywhere(qc: QueryClient) {
  await qc.cancelQueries();
  qc.clear();
  await supabase.auth.signOut();
}
