import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

// "Was this text written by this service's AI?" (EU AI Act, Article 50(2): marked content must be detectable).
export const Route = createFileRoute("/api/public/ai-content/verify")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const [
          { verifyGenerated },
          { supabaseAdmin },
          { readLimitedJson },
          { getLimiter },
          { clientIp, tooMany },
        ] = await Promise.all([
          import("@/server/ai/provenance"),
          import("@/integrations/supabase/client.server"),
          import("@/server/http/body"),
          import("@/server/ratelimit/instance"),
          import("@/server/ratelimit"),
        ]);
        const budget = await getLimiter()?.check(`ai-verify:${clientIp(request)}`, 30, 60);
        if (budget && !budget.allowed) return tooMany(budget.retryAfter);
        const body = z
          .object({ text: z.string().min(1).max(20_000) })
          .safeParse(await readLimitedJson(request, 64 * 1024).catch(() => null));
        if (!body.success)
          return Response.json(
            { error: "Send { text } of up to 20,000 characters" },
            { status: 400 },
          );
        return Response.json(await verifyGenerated(supabaseAdmin as never, body.data.text));
      },
    },
  },
});
