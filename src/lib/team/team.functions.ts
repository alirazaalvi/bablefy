import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Server-function wrapper; delivery logic lives in src/server/email/invitation.ts.
export const sendInvitationEmailFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ token: z.string().min(20).max(200) }))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { createEmailSender } = await import("@/server/email/sender");
    const { sendInvitationEmail } = await import("@/server/email/invitation");
    // Invitations send mail to any address, so they have a much smaller budget than other actions.
    const { getLimiter } = await import("@/server/ratelimit/instance");
    const budget = await getLimiter()?.check(`invite:${context.userId}`, 20, 3600);
    if (budget && !budget.allowed)
      throw new Error("Too many invitation emails. Try again later, or share the link yourself.");
    const origin = new URL(getRequest().url).origin;
    const sender = createEmailSender({
      EMAIL_API_KEY: process.env["EMAIL_API_KEY"],
      EMAIL_FROM: process.env["EMAIL_FROM"],
      EMAIL_API_URL: process.env["EMAIL_API_URL"],
    });
    return sendInvitationEmail(
      { admin: supabaseAdmin as never, sender, userId: context.userId, origin },
      data,
    );
  });
