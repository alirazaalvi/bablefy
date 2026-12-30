#!/usr/bin/env bash
set -euo pipefail

node --input-type=module <<'JS'
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const path = "/dev-state/secrets.env";
try {
  const saved = readFileSync(path, "utf8");
  if (!/^JWT_SECRET=[a-f0-9]{64}\nAPP_ENCRYPTION_KEY=[a-zA-Z0-9+/]{43}=\nCRON_SECRET=[a-f0-9]{64}\n$/.test(saved)) {
    throw new Error("The development secret file is incomplete");
  }
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  const secrets = [
    "JWT_SECRET=" + randomBytes(32).toString("hex"),
    "APP_ENCRYPTION_KEY=" + randomBytes(32).toString("base64"),
    "CRON_SECRET=" + randomBytes(32).toString("hex"),
  ].join("\n") + "\n";
  writeFileSync(path, secrets, { mode: 0o600, flag: "wx" });
}
JS

bash scripts/migrate.sh
bash scripts/self-host/configure-entitlements.sh
if [[ "${BABLEFY_DEV_SEED:-1}" == 1 ]]; then
  bun --no-env-file scripts/dev-compose/seed.ts
fi
exec node --env-file=/dev-state/secrets.env node_modules/vite/bin/vite.js --host 0.0.0.0 --port 8080 --strictPort
