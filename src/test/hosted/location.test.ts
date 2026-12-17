// @vitest-environment node
import { expect, it } from "vitest";
import { storageLocation } from "@/server/hosted-readiness/location";

it("reports only an operator-configured storage location without revealing other settings", () => {
  const result = storageLocation({
    BABLEFY_STORAGE_LOCATION: "EU (Frankfurt)",
    BABLEFY_STORAGE_LOCATION_VERIFIED: "true",
    DATABASE_URL: "secret-value",
  });
  expect(result).toEqual({ location: "EU (Frankfurt)", verified: true });
  expect(JSON.stringify(result)).not.toContain("secret-value");
});
it("reports unknown instead of guessing when no verified location is configured", () => {
  expect(storageLocation({})).toEqual({ location: null, verified: false });
  expect(storageLocation({ BABLEFY_STORAGE_LOCATION: "EU (Frankfurt)" })).toEqual({
    location: null,
    verified: false,
  });
  expect(
    storageLocation({
      BABLEFY_STORAGE_LOCATION: "https://user:secret@example.test",
      BABLEFY_STORAGE_LOCATION_VERIFIED: "true",
    }),
  ).toEqual({ location: null, verified: false });
});

it("exposes location only to authenticated users and never caches the response", async () => {
  const { hostedReadiness } = await import("@/server/hosted-readiness/http");
  const request = new Request("https://example.test/api/public/hosted-readiness");
  const env = {
    BABLEFY_STORAGE_LOCATION: "EU (Frankfurt)",
    BABLEFY_STORAGE_LOCATION_VERIFIED: "true",
    JWT_SECRET: "secret-value",
  };
  const denied = await hostedReadiness(request, { env, authenticate: async () => false });
  expect(denied.status).toBe(401);
  expect(await denied.text()).not.toContain("Frankfurt");
  const allowed = await hostedReadiness(request, { env, authenticate: async () => true });
  expect(allowed.status).toBe(200);
  expect(allowed.headers.get("cache-control")).toBe("no-store");
  expect(await allowed.json()).toEqual({ location: "EU (Frankfurt)", verified: true });
});
