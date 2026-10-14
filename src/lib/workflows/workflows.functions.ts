import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Creates a trigger; webhook and repo-push secrets are returned once and stored encrypted.
export const createTriggerFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      workflowId: z.string().uuid(),
      kind: z.enum(["webhook", "repo_push", "schedule"]),
      config: z
        .object({
          every: z.enum(["hourly", "daily"]),
          hour: z.number().int().min(0).max(23).optional(),
        })
        .partial()
        .optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { encryptSecret } = await import("@/server/secrets/crypto");
    const { createTrigger } = await import("@/server/workflows/trigger-admin");
    return createTrigger(
      {
        supabase: context.supabase as never,
        admin: supabaseAdmin as never,
        userId: context.userId,
        encrypt: encryptSecret,
      },
      data as never,
    );
  });
