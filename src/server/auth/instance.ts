import { getRunner } from "@/server/db/instance";
import { createEmailSender } from "@/server/email/sender";
import { createAuthService } from "./service";

export const jwtSecret = () => process.env["JWT_SECRET"];

/** The auth service bound to the production database and email provider. */
export function getAuthService() {
  const sender = createEmailSender({
    EMAIL_API_KEY: process.env["EMAIL_API_KEY"],
    EMAIL_FROM: process.env["EMAIL_FROM"],
    EMAIL_API_URL: process.env["EMAIL_API_URL"],
  });
  return createAuthService({
    secret: jwtSecret() ?? "",
    sql: async (sql, params) =>
      (await getRunner().run({ role: "service_role" }, [{ sql, params }]))[0] ?? [],
    sendResetEmail: sender
      ? (to, link) =>
          sender.send({
            to,
            subject: "Reset your Lokalize password",
            text: `Choose a new password: ${link}\n\nThis link expires in one hour. If you did not ask for it, ignore this email.`,
            html: `<p>Choose a new password:</p><p><a href="${link}">Reset password</a></p><p>This link expires in one hour. If you did not ask for it, ignore this email.</p>`,
          })
      : undefined,
  });
}
