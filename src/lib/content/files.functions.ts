import { ENV_KEY } from "@/lib/projects/env-key";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const format = z.enum([
  "json",
  "yaml",
  "xliff",
  "po",
  "android_xml",
  "ios_strings",
  "properties",
  "arb",
  "csv",
  "resx",
]);
const env = z.string().regex(ENV_KEY);

// Thin wrappers: logic and tests live in src/server/import-export/files.ts.
export const importFileFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      projectId: z.string().uuid(),
      env,
      locale: z.string().min(2).max(35),
      format,
      filename: z.string().max(255),
      text: z.string().max(11_000_000),
      strategy: z.enum(["keep", "overwrite"]),
    }),
  )
  .handler(async ({ data, context }) => {
    const { importFile, FileError } = await import("@/server/import-export/files");
    try {
      return { ok: true as const, report: await importFile(context.supabase as never, data) };
    } catch (e) {
      if (e instanceof FileError) return { ok: false as const, message: e.message };
      throw e;
    }
  });

export const exportFileFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      projectId: z.string().uuid(),
      env,
      locale: z.string().min(2).max(35),
      format: format.optional(),
      includeAll: z.boolean().optional(),
      pseudo: z.boolean().optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const { exportProject, FileError } = await import("@/server/import-export/files");
    try {
      return {
        ok: true as const,
        file: await exportProject(context.supabase as never, context.userId, {
          ...data,
          spreadsheetSafe: true,
        }),
      };
    } catch (e) {
      if (e instanceof FileError) return { ok: false as const, message: e.message };
      throw e;
    }
  });

export const importLokaliseFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      projectId: z.string().uuid(),
      env,
      text: z.string().max(11_000_000),
      approveReviewed: z.boolean(),
    }),
  )
  .handler(async ({ data, context }) => {
    const { importLokalise, FileError } = await import("@/server/import-export/files");
    try {
      return { ok: true as const, report: await importLokalise(context.supabase as never, data) };
    } catch (e) {
      if (e instanceof FileError) return { ok: false as const, message: e.message };
      throw e;
    }
  });
