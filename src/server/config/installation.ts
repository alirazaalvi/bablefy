/** Return setting names only; never return configuration values. */
export function configurationErrors(env: Record<string, string | undefined>): string[] {
  const required = ["DATABASE_URL", "JWT_SECRET", "APP_ENCRYPTION_KEY", "CRON_SECRET"] as const;
  const errors = required.filter((name) => !env[name]?.trim()).map((name) => `${name} is required`);
  if (env["DATABASE_URL"]) {
    try {
      const url = new URL(env["DATABASE_URL"]);
      if (
        !["postgres:", "postgresql:"].includes(url.protocol) ||
        !url.hostname ||
        url.pathname.length < 2
      )
        throw new Error();
    } catch {
      errors.push("DATABASE_URL must be a PostgreSQL connection URL with a database name");
    }
  }
  if (env["JWT_SECRET"] && env["JWT_SECRET"].length < 32)
    errors.push("JWT_SECRET must be at least 32 characters");
  if (env["APP_ENCRYPTION_KEY"]) {
    try {
      const key = env["APP_ENCRYPTION_KEY"];
      if (!/^[A-Za-z0-9+/]{43}=$/.test(key) || atob(key).length !== 32) throw new Error();
    } catch {
      errors.push("APP_ENCRYPTION_KEY must encode 32 bytes as base64");
    }
  }
  const mode = env["BABLEFY_DEPLOYMENT_MODE"] || "hosted";
  if (!["hosted", "self-hosted"].includes(mode))
    errors.push("BABLEFY_DEPLOYMENT_MODE must be hosted or self-hosted");
  if (mode === "self-hosted" && !env["BABLEFY_PUBLIC_ORIGIN"])
    errors.push("BABLEFY_PUBLIC_ORIGIN is required in self-hosted mode");
  if (env["BABLEFY_PUBLIC_ORIGIN"]) {
    try {
      const url = new URL(env["BABLEFY_PUBLIC_ORIGIN"]);
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
      if (
        url.origin !== env["BABLEFY_PUBLIC_ORIGIN"] ||
        url.username ||
        url.password ||
        !(url.protocol === "https:" || (local && url.protocol === "http:"))
      )
        throw new Error();
    } catch {
      errors.push("BABLEFY_PUBLIC_ORIGIN must be an HTTPS origin (HTTP is allowed for localhost)");
    }
  }
  return errors;
}
