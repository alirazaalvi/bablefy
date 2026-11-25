import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ALL_PROVIDER_IDS } from "@/lib/ai/providers-catalog";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Thin wrappers over src/server/secrets/providers.ts so keys are encrypted server-side and never returned.
export const saveProviderKeyFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      orgId: z.string().uuid(),
      provider: z.enum(ALL_PROVIDER_IDS),
      model: z.string().max(100),
      key: z.string().min(1).max(500),
      makeDefault: z.boolean(),
    }),
  )
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { encryptSecret } = await import("@/server/secrets/crypto");
    const { saveProviderKey } = await import("@/server/secrets/providers");
    return saveProviderKey(
      {
        supabase: context.supabase as never,
        admin: supabaseAdmin as never,
        userId: context.userId,
        encrypt: encryptSecret,
        // The browser tests run without internet; the development server accepts any key that does not start with "bad".
        ...(import.meta.env.DEV && process.env["AI_FAKE"] === "1"
          ? {
              test: async (_p: string, k: string) =>
                k.startsWith("bad") ? "The provider rejected this key." : null,
            }
          : {}),
      },
      data,
    );
  });

export const saveSsoSecretFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ orgId: z.string().uuid(), secret: z.string().min(1).max(1000) }))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { encryptSecret } = await import("@/server/secrets/crypto");
    const { saveSsoSecret } = await import("@/server/secrets/providers");
    return saveSsoSecret(
      {
        supabase: context.supabase as never,
        admin: supabaseAdmin as never,
        userId: context.userId,
        encrypt: encryptSecret,
      },
      data,
    );
  });

export const testProviderKeyFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      orgId: z.string().uuid(),
      provider: z.enum(ALL_PROVIDER_IDS),
      model: z.string().max(100).optional(),
      /** Omitted to test the saved key. */
      key: z.string().max(500).optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    // Each test is a real request to the provider, so it has its own small budget.
    const { getLimiter } = await import("@/server/ratelimit/instance");
    const budget = await getLimiter()?.check(`keytest:${context.userId}`, 20, 60);
    if (budget && !budget.allowed) throw new Error("Too many tests. Wait a minute and try again.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { decryptSecret } = await import("@/server/secrets/crypto");
    const { testProviderConnection } = await import("@/server/secrets/providers");
    return testProviderConnection(
      {
        supabase: context.supabase as never,
        admin: supabaseAdmin as never,
        userId: context.userId,
        decrypt: decryptSecret,
        // As in saveProviderKeyFn: the browser tests have no internet.
        ...(import.meta.env.DEV && process.env["AI_FAKE"] === "1"
          ? {
              attempt: async (_p: string, k: string) =>
                k.startsWith("bad") ? "The provider rejected this key." : null,
            }
          : {}),
      },
      data as never,
    );
  });
