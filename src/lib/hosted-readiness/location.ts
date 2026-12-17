import { supabase } from "@/integrations/supabase/client";

type Location = { location: string | null; verified: boolean };
export async function fetchStorageLocation(): Promise<Location> {
  const { data } = await supabase.auth.getSession();
  if (!data.session?.access_token) throw new Error("Sign in required");
  const response = await fetch("/api/public/hosted-readiness", {
    headers: { authorization: `Bearer ${data.session.access_token}` },
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Storage location unavailable");
  const value: unknown = await response.json();
  if (!value || typeof value !== "object") throw new Error("Storage location unavailable");
  const location = value as Record<string, unknown>;
  if (
    location["verified"] === true &&
    typeof location["location"] === "string" &&
    /^[\p{L}\p{N} ()/.,-]{1,100}$/u.test(location["location"])
  )
    return { verified: true, location: location["location"] };
  return { verified: false, location: null };
}
export function storageLocationHint(value?: Location): string {
  return value?.verified && value.location
    ? `Preference only; operator-reported storage location: ${value.location}. This is not a residency guarantee.`
    : "Preference only; actual storage location is unavailable. This is not a residency guarantee.";
}
