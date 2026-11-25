import { createFileRoute } from "@tanstack/react-router";

// For uptime monitors (Azure availability tests, Grafana synthetic monitoring, or any other).
export const Route = createFileRoute("/api/public/health")({
  server: {
    handlers: {
      GET: async () => {
        const [{ health }, { getRunner }] = await Promise.all([
          import("@/server/telemetry/endpoints"),
          import("@/server/db/instance"),
        ]);
        return health(() => getRunner().run({ role: "service_role" }, [{ sql: "select 1" }]));
      },
    },
  },
});
