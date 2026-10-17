import { getAuthService, jwtSecret } from "@/server/auth/instance";
import { getRunner } from "@/server/db/instance";
import { createEmailSender } from "@/server/email/sender";
import type { AdminDeps } from "./http";

export function getAdminDeps(): AdminDeps {
  const sender = createEmailSender({
    EMAIL_API_KEY: process.env["EMAIL_API_KEY"],
    EMAIL_FROM: process.env["EMAIL_FROM"],
    EMAIL_API_URL: process.env["EMAIL_API_URL"],
  });
  return {
    secret: jwtSecret(),
    sql: async (sql, params) =>
      (await getRunner().run({ role: "service_role" }, [{ sql, params }]))[0] ?? [],
    auth: getAuthService(),
    sendEmail: sender ? (m) => sender.send(m) : null,
  };
}
