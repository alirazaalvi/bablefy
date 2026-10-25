import { createFileRoute } from "@tanstack/react-router";

// Sign-up, sign-in, refresh-token rotation, sign-out and password flows. See src/server/auth/http.ts.
async function handle({ request, params }: { request: Request; params: { _splat?: string } }) {
  const [{ handleAuth }, { getAuthService, jwtSecret }, { getLimiter }] = await Promise.all([
    import("@/server/auth/http"),
    import("@/server/auth/instance"),
    import("@/server/ratelimit/instance"),
  ]);
  return handleAuth(request, params._splat ?? "", {
    service: getAuthService(),
    secret: jwtSecret(),
    limiter: getLimiter(),
  });
}

export const Route = createFileRoute("/api/auth/$")({
  server: { handlers: { GET: handle, POST: handle } },
});
