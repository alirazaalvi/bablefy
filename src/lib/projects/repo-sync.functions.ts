import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Thin server-function wrappers; the logic lives in token.ts so it can be tested without the framework.
export const saveRepoTokenFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ projectId: z.string().uuid(), token: z.string().min(1).max(1000) }))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { encryptSecret } = await import("@/server/secrets/crypto");
    const { saveRepoToken } = await import("@/server/repo-sync/token");
    return saveRepoToken(
      {
        supabase: context.supabase as never,
        admin: supabaseAdmin as never,
        userId: context.userId,
        encrypt: encryptSecret,
      },
      data,
    );
  });

export const testRepoConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ projectId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { decryptSecret } = await import("@/server/secrets/crypto");
    const { testRepoConnection } = await import("@/server/repo-sync/token");
    return testRepoConnection(
      {
        supabase: context.supabase as never,
        admin: supabaseAdmin as never,
        userId: context.userId,
        decrypt: decryptSecret,
      },
      data,
    );
  });
