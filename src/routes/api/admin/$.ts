import { createFileRoute } from "@tanstack/react-router";

// Platform administration API; only platform admins pass the guard in src/server/admin/http.ts.
async function handle({ request, params }: { request: Request; params: { _splat?: string } }) {
  const [{ handleAdmin }, { getAdminDeps }] = await Promise.all([
    import("@/server/admin/http"),
    import("@/server/admin/instance"),
  ]);
  return handleAdmin(request, `/${params._splat ?? ""}`, getAdminDeps());
}

export const Route = createFileRoute("/api/admin/$")({
  server: { handlers: { GET: handle, POST: handle, PUT: handle } },
});
