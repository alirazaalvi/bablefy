import { Buffer } from "node:buffer";
import { screenshotBucket } from "@/server/assets/bucket";
import type { Bucket } from "@/server/assets/http";
import type { Admin } from "./translate";

export type Screenshot = { type: "image/png" | "image/jpeg"; data: string };
type Asset = { key_id: string; path: string; content_type: Screenshot["type"]; size_bytes: number };
const MAX_BYTES = 2 * 1024 * 1024;
export function supportsScreenshot(provider: string, model: string) {
  return (
    (provider === "anthropic" && /^claude-(?:3|sonnet|haiku|opus)-/.test(model)) ||
    (provider === "openai" && (!model || /^gpt-(?:4o|4\.1|5)(?:-|$)/.test(model)))
  );
}

/** VIS-2. Resolve one eligible attachment per key. Only read bytes inside the bounded translation worker. */
export async function screenshotLoaders(
  admin: Admin,
  org: string,
  project: string,
  environment: string | undefined,
  keys: string[],
) {
  const loads = new Map<string, () => Promise<Screenshot | undefined>>();
  const bucket = screenshotBucket();
  if (!bucket || !keys.length) return loads;
  try {
    const { data, error } = await admin.rpc("ai_screenshot_assets", {
      _org: org,
      _project: project,
      _keys: [...new Set(keys)],
      _environment: environment ?? null,
    });
    if (error || !Array.isArray(data)) return loads;
    for (const asset of data as Asset[]) {
      const prefix = [org, project, asset.key_id, ""].join("/");
      if (
        !keys.includes(asset.key_id) ||
        !asset.path.startsWith(prefix) ||
        !/^(?!\.{1,2}$)[A-Za-z0-9._-]{1,130}$/.test(asset.path.slice(prefix.length))
      )
        continue;
      if (
        !Number.isInteger(asset.size_bytes) ||
        asset.size_bytes <= 0 ||
        asset.size_bytes > MAX_BYTES ||
        !["image/png", "image/jpeg"].includes(asset.content_type)
      )
        continue;
      loads.set(asset.key_id, () => readScreenshot(bucket, asset));
    }
  } catch {
    /* Missing migration or unavailable storage must leave text translation usable. */
  }
  return loads;
}

async function readScreenshot(bucket: Bucket, asset: Asset): Promise<Screenshot | undefined> {
  try {
    const file = await bucket.get(asset.path);
    if (!file) return;
    const type = asset.content_type;
    const reader = file.body.getReader();
    try {
      if (file.httpMetadata?.contentType !== type) return;
      const bytes = Buffer.alloc(asset.size_bytes);
      let offset = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!(value instanceof Uint8Array) || offset + value.byteLength > bytes.length) return;
        bytes.set(value, offset);
        offset += value.byteLength;
      }
      const signature = type === "image/png" ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
      if (offset === bytes.length && signature.every((v, i) => bytes[i] === v))
        return { type, data: bytes.toString("base64") };
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  } catch {
    /* Missing, unreadable or deleted objects fall back to text. */
  }
  return;
}
