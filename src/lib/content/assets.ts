import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";

export const ASSET_BUCKET = "key-assets";
export const MAX_ASSET_BYTES = 5 * 1024 * 1024;
export const ASSET_TYPES = ["image/png", "image/jpeg"];

export interface KeyAsset {
  id: string;
  path: string;
  content_type: string;
  size_bytes: number;
  url?: string;
}

export function validateAsset(file: { type: string; size: number }): string | null {
  if (!ASSET_TYPES.includes(file.type)) return "Screenshots must be PNG or JPEG images.";
  if (file.size > MAX_ASSET_BYTES) return "Screenshots must be 5 MB or smaller.";
  if (file.size === 0) return "That file is empty.";
  return null;
}

const safeName = (n: string) => n.replace(/[^A-Za-z0-9._-]+/g, "-").slice(-80) || "screenshot";

/** Whether this deployment has somewhere to keep screenshots. */
export async function fetchStorageAvailable(): Promise<boolean> {
  try {
    const res = await fetch("/api/assets");
    return res.ok && ((await res.json()) as { available?: boolean }).available === true;
  } catch {
    return false;
  }
}

export async function uploadAsset(
  orgId: string,
  projectId: string,
  keyId: string,
  file: File,
): Promise<void> {
  const problem = validateAsset(file);
  if (problem) throw new Error(problem);
  const path = `${orgId}/${projectId}/${keyId}/${crypto.randomUUID()}-${safeName(file.name)}`;
  const up = await supabase.storage
    .from(ASSET_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });
  if (up.error) throw new Error(errorMessage(up.error, "Upload failed"));
  const row = await supabase.from("key_assets").insert({
    org_id: orgId,
    project_id: projectId,
    key_id: keyId,
    path,
    content_type: file.type,
    size_bytes: file.size,
  });
  if (row.error) {
    await supabase.storage.from(ASSET_BUCKET).remove([path]);
    throw new Error(errorMessage(row.error));
  }
}

export async function fetchAssets(keyId: string): Promise<KeyAsset[]> {
  const { data, error } = await supabase
    .from("key_assets")
    .select("id, path, content_type, size_bytes")
    .eq("key_id", keyId)
    .order("created_at");
  if (error) throw new Error(errorMessage(error));
  return Promise.all(
    ((data ?? []) as KeyAsset[]).map(async (a) => {
      const signed = await supabase.storage.from(ASSET_BUCKET).createSignedUrl(a.path, 3600);
      return signed.data ? { ...a, url: signed.data.signedUrl } : a;
    }),
  );
}

export async function deleteAsset(asset: Pick<KeyAsset, "id" | "path">): Promise<void> {
  const row = await supabase.from("key_assets").delete().eq("id", asset.id);
  if (row.error) throw new Error(errorMessage(row.error));
  await supabase.storage.from(ASSET_BUCKET).remove([asset.path]);
}
