import { createFileRoute } from "@tanstack/react-router";

// Screenshot upload, signed links and removal. See src/server/assets/http.ts.
const handle = async ({ request }: { request: Request }) => {
  const [
    { handleAssets },
    { screenshotBucket },
    { getDatabase },
    { identityFromRequest },
    { jwtSecret },
    { getLimiter },
  ] = await Promise.all([
    import("@/server/assets/http"),
    import("@/server/assets/bucket"),
    import("@/server/db/instance"),
    import("@/server/auth/http"),
    import("@/server/auth/instance"),
    import("@/server/ratelimit/instance"),
  ]);
  return handleAssets(request, {
    bucket: screenshotBucket(),
    database: getDatabase() as never,
    identity: (req) => identityFromRequest(req, jwtSecret()),
    secret: jwtSecret(),
    limiter: getLimiter(),
  });
};

export const Route = createFileRoute("/api/assets")({
  server: { handlers: { GET: handle, PUT: handle, POST: handle, DELETE: handle } },
});
