// @vitest-environment node
import { describe, expect, it } from "vitest";
import { configurationErrors } from "../installation";

describe("deployment configuration", () => {
  it("reports missing required settings without exposing their values", () => {
    const errors = configurationErrors({ JWT_SECRET: "secret-value" });
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining("DATABASE_URL"),
        expect.stringContaining("APP_ENCRYPTION_KEY"),
        expect.stringContaining("CRON_SECRET"),
      ]),
    );
    expect(errors.join(" ")).not.toContain("secret-value");
  });
});

it("rejects malformed configuration without echoing secret or URL contents", () => {
  const errors = configurationErrors({
    DATABASE_URL: "postgres://secret-value",
    JWT_SECRET: "short",
    APP_ENCRYPTION_KEY: "not-a-key",
    CRON_SECRET: "present",
    BABLEFY_PUBLIC_ORIGIN: "http://example.test/path?token=secret-value",
  });
  expect(errors.join(" ")).toContain("DATABASE_URL");
  expect(errors.join(" ")).toContain("JWT_SECRET");
  expect(errors.join(" ")).toContain("APP_ENCRYPTION_KEY");
  expect(errors.join(" ")).toContain("BABLEFY_PUBLIC_ORIGIN");
  expect(errors.join(" ")).not.toContain("secret-value");
});

it("requires a public origin for self-hosted mode and rejects unknown profiles", () => {
  const base = {
    DATABASE_URL: "postgres://user:password@localhost/bablefy",
    JWT_SECRET: "a".repeat(32),
    APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    CRON_SECRET: "cron",
  };
  expect(
    configurationErrors({ ...base, BABLEFY_DEPLOYMENT_MODE: "self-hosted" }).join(" "),
  ).toContain("BABLEFY_PUBLIC_ORIGIN");
  expect(configurationErrors({ ...base, BABLEFY_DEPLOYMENT_MODE: "other" }).join(" ")).toContain(
    "BABLEFY_DEPLOYMENT_MODE",
  );
  expect(
    configurationErrors({
      ...base,
      BABLEFY_DEPLOYMENT_MODE: "self-hosted",
      BABLEFY_PUBLIC_ORIGIN: "http://localhost:8080",
    }),
  ).toEqual([]);
});
