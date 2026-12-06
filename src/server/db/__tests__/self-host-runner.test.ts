// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  pg: vi.fn(() => ({ run: vi.fn() })),
  neon: vi.fn(() => ({ run: vi.fn() })),
}));
vi.mock("../pg-dev", () => ({ getPoolRunner: mocks.pg }));
vi.mock("../neon", () => ({ createNeonRunner: mocks.neon }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.clearAllMocks();
});

it("uses the TCP PostgreSQL runner for an explicitly self-hosted production deployment", async () => {
  vi.stubEnv("PROD", true);
  vi.stubEnv("DEV", false);
  vi.stubEnv("BABLEFY_NODE_RUNTIME", "true");
  vi.stubEnv("BABLEFY_DEPLOYMENT_MODE", "self-hosted");
  vi.stubEnv("DATABASE_DRIVER", "pg");
  vi.stubEnv("DATABASE_URL", "postgres://local/test");
  const { getRunner } = await import("../instance");
  await getRunner().run({ role: "anon" }, []);
  expect(mocks.pg).toHaveBeenCalledWith("postgres://local/test", "self-hosted");
  expect(mocks.neon).not.toHaveBeenCalled();
});
