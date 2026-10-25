import { createFileRoute } from "@tanstack/react-router";

// Over-the-air translations for apps: /api/public/ota/<distribution token>/<locale>.json. See src/server/ota/handler.ts.
async function handle({ request, params }: { request: Request; params: { _splat?: string } }) {
  const [{ handleOta }, { supabaseAdmin }, { exportProject }] = await Promise.all([
    import("@/server/ota/handler"),
    import("@/integrations/supabase/client.server"),
    import("@/server/import-export/files"),
  ]);
  const { getLimiter } = await import("@/server/ratelimit/instance");
  return handleOta(request, params._splat ?? "", {
    limiter: getLimiter(),
    lookup: async (token) => {
      const { data, error } = await supabaseAdmin.rpc(
        "distribution_by_token" as never,
        { _token: token } as never,
      );
      if (error) throw error;
      return (((data as unknown[] | null) ?? [])[0] as never) ?? null;
    },
    load: (d, locale, format) =>
      exportProject(supabaseAdmin as never, null, {
        projectId: d.project_id,
        env: d.environment,
        locale,
        format,
        includeAll: d.include_unapproved,
      }),
  });
}

export const Route = createFileRoute("/api/public/ota/$")({
  server: {
    handlers: {
      GET: handle,
      HEAD: handle,
      OPTIONS: handle,
      POST: handle,
      PUT: handle,
      PATCH: handle,
      DELETE: handle,
    },
  },
});
