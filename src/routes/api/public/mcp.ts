import { createFileRoute } from "@tanstack/react-router";

// Model Context Protocol endpoint for AI agents (Claude, Cursor, ...). Authenticated with an organization API key.
// See src/server/mcp/protocol.ts.
async function handle({ request }: { request: Request }) {
  const [{ handleMcp }, { supabaseAdmin }, { getAiRuntime }, { getLimiter }] = await Promise.all([
    import("@/server/mcp/protocol"),
    import("@/integrations/supabase/client.server"),
    import("@/server/ai/instance"),
    import("@/server/ratelimit/instance"),
  ]);
  return handleMcp(request, {
    admin: supabaseAdmin as never,
    ai: await getAiRuntime(),
    limiter: getLimiter(),
  });
}

export const Route = createFileRoute("/api/public/mcp")({
  server: { handlers: { POST: handle, GET: handle, DELETE: handle } },
});
