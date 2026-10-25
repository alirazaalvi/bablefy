import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";

export interface ViewFilters {
  projectId: string | null;
  q: string;
  status: string;
  tag: string | null;
  hidden: string[];
}
export interface SavedView {
  id: string;
  user_id: string;
  name: string;
  shared: boolean;
  filters: Partial<ViewFilters>;
}

const check = <T>(r: { data: T | null; error: unknown }): T => {
  if (r.error) throw new Error(errorMessage(r.error));
  return r.data as T;
};

export const fetchViews = async (orgId: string) =>
  (check(
    await supabase
      .from("saved_views")
      .select("id, user_id, name, shared, filters")
      .eq("org_id", orgId)
      .order("name"),
  ) as unknown as SavedView[]) ?? [];

export async function saveView(orgId: string, name: string, shared: boolean, filters: ViewFilters) {
  if (!name.trim()) throw new Error("Give the view a name.");
  const r = await supabase
    .from("saved_views")
    .insert({ org_id: orgId, name: name.trim(), shared, filters: filters as never });
  if (r.error) {
    if (/duplicate|unique/i.test(errorMessage(r.error)))
      throw new Error("You already have a view with that name.");
    throw new Error(errorMessage(r.error));
  }
}
export const deleteView = async (id: string) =>
  void check(await supabase.from("saved_views").delete().eq("id", id));
