import { createFileRoute } from "@tanstack/react-router";

// Public API v1 (OPS-4): list the organization's active projects with a read-scoped API key.
export const Route = createFileRoute("/api/public/v1/projects")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { authenticateApiKey, requireScope, errorResponse } =
          await import("@/server/api-keys/auth");
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        try {
          const principal = await authenticateApiKey(request, supabaseAdmin as never);
          requireScope(principal, "read");
          const { data, error } = await supabaseAdmin
            .from("projects")
            .select("id, name, format, source_locale, created_at")
            .eq("org_id", principal.orgId)
            .is("archived_at", null)
            .order("name");
          if (error) throw error;
          return Response.json({ projects: data });
        } catch (e) {
          return errorResponse(e);
        }
      },
    },
  },
});
