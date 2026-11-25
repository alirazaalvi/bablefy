import { createFileRoute } from "@tanstack/react-router";

// Errors caught in the browser (see src/lib/report-error.ts).
export const Route = createFileRoute("/api/public/client-error")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const [{ clientError }, { telemetry }, { getLimiter }] = await Promise.all([
          import("@/server/telemetry/endpoints"),
          import("@/server/telemetry"),
          import("@/server/ratelimit/instance"),
        ]);
        return clientError(request, {
          capture: (c) => {
            console.log("[browser]", c.error?.name, c.attributes?.["page"]);
            telemetry.capture(c);
          },
          limiter: getLimiter(),
        });
      },
    },
  },
});
