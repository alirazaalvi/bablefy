import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Thin wrappers over src/server/secrets/providers.ts so keys are encrypted server-side and never returned.
export const saveProviderKeyFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      orgId: z.string().uuid(),
      provider: z.enum(["anthropic", "openai", "deepl", "google"]),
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
