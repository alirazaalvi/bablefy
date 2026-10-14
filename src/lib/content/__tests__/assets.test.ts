import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));

import {
  ASSET_BUCKET,
  MAX_ASSET_BYTES,
  deleteAsset,
  fetchAssets,
  uploadAsset,
  validateAsset,
} from "@/lib/content/assets";

const file = (name: string, type: string, size = 100) =>
  new File([new Uint8Array(size)], name, { type });

// Covers CNT-13: screenshots are validated, stored under the tenant path and shown through signed URLs.
describe("key assets", () => {
  beforeEach(() => supabaseMock.reset());

  it("accepts PNG/JPEG up to 5 MB and rejects other types, oversize and empty files", () => {
    expect(validateAsset({ type: "image/png", size: 10 })).toBeNull();
    expect(validateAsset({ type: "image/jpeg", size: MAX_ASSET_BYTES })).toBeNull();
    expect(validateAsset({ type: "image/gif", size: 10 })).toMatch(/PNG or JPEG/);
    expect(validateAsset({ type: "image/png", size: MAX_ASSET_BYTES + 1 })).toMatch(/5 MB/);
    expect(validateAsset({ type: "image/png", size: 0 })).toMatch(/empty/);
  });

  it("uploads under {org}/{project}/{key}/ and records the asset row", async () => {
    await uploadAsset("org1", "p1", "k1", file("My Screen (1).png", "image/png"));
    expect(supabaseMock.buckets).toContain(ASSET_BUCKET);
    const path = supabaseMock.storage.upload.mock.calls[0]![0] as string;
    expect(path).toMatch(/^org1\/p1\/k1\/[0-9a-f-]{36}-My-Screen-1-.png$/);
    expect(
      supabaseMock.calls.find((c) => c.table === "key_assets" && c.op === "insert")?.payload,
    ).toMatchObject({
      org_id: "org1",
      project_id: "p1",
      key_id: "k1",
      path,
      content_type: "image/png",
      size_bytes: 100,
    });
  });

  it("rejects invalid files before any request", async () => {
    await expect(uploadAsset("o", "p", "k", file("a.gif", "image/gif"))).rejects.toThrow(
      /PNG or JPEG/,
    );
    expect(supabaseMock.storage.upload).not.toHaveBeenCalled();
  });

  it("removes the uploaded object when the database row is refused", async () => {
    supabaseMock.onTable("key_assets", () => ({
      data: null,
      error: { message: "new row violates row-level security policy" },
    }));
    await expect(uploadAsset("o", "p", "k", file("a.png", "image/png"))).rejects.toThrow(
      /row-level security/,
    );
    expect(supabaseMock.storage.remove).toHaveBeenCalledTimes(1);
  });

  it("surfaces storage errors", async () => {
    supabaseMock.storage.upload.mockResolvedValueOnce({
      data: null as never,
      error: { message: "Bucket not found" },
    });
    await expect(uploadAsset("o", "p", "k", file("a.png", "image/png"))).rejects.toThrow(
      "Bucket not found",
    );
    expect(supabaseMock.calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("lists assets with signed URLs and deletes both row and object", async () => {
    supabaseMock.onTable("key_assets", (c) =>
      c.op === "select"
        ? [{ id: "a1", path: "o/p/k/x.png", content_type: "image/png", size_bytes: 10 }]
        : null,
    );
    const [a] = await fetchAssets("k1");
    expect(a?.url).toContain("https://storage.test/o/p/k/x.png");
    await deleteAsset({ id: "a1", path: "o/p/k/x.png" });
    expect(supabaseMock.storage.remove).toHaveBeenCalledWith(["o/p/k/x.png"]);
    expect(supabaseMock.calls.find((c) => c.op === "delete")?.filters).toContainEqual([
      "eq",
      "id",
      "a1",
    ]);
  });
});
