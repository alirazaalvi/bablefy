import { configurationErrors } from "../../src/server/config/installation.ts";

// Validate before importing Nitro: importing the built entry opens the listening socket.
process.env.BABLEFY_DEPLOYMENT_MODE ??= "self-hosted";
const errors = configurationErrors(process.env);
if (process.env.BABLEFY_DEPLOYMENT_MODE !== "self-hosted")
  errors.push("BABLEFY_DEPLOYMENT_MODE must be self-hosted for this entrypoint");
if (errors.length) {
  console.error(`Invalid deployment configuration: ${errors.join("; ")}`);
  process.exitCode = 1;
} else if (!process.argv.includes("--check-config")) {
  await import("../../.output/server/index.mjs");
}
