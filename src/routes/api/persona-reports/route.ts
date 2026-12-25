import { createFileRoute } from "@tanstack/react-router";

async function handler({ request }: { request: Request }) {
  const [{ handleReports }, { getRunner }, { jwtSecret }] = await Promise.all([
    import("@/server/persona-reports/http"),
    import("@/server/db/instance"),
    import("@/server/auth/instance"),
  ]);
  return handleReports(request, { runner: getRunner(), secret: jwtSecret() });
}
export const Route = createFileRoute("/api/persona-reports")({
  server: { handlers: { GET: handler, POST: handler } },
});
