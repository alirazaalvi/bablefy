import { getRunner } from "@/server/db/instance";
import { createLimiter, type Limiter } from "./index";

/** The shared limiter, or undefined when RATE_LIMITS=off (local development and the end-to-end suite). */
export function getLimiter(): Limiter | undefined {
  if (process.env["RATE_LIMITS"] === "off") return undefined;
  return createLimiter(
    async (sql, params) =>
      (await getRunner().run({ role: "service_role" }, [{ sql, params }]))[0] ?? [],
  );
}
