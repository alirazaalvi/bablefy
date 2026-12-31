export function screenshotBindings(bucket, jurisdiction) {
  if (bucket === undefined && jurisdiction === undefined) return [];
  if (typeof bucket !== "string" || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket))
    throw new Error("Invalid screenshot bucket");
  if (jurisdiction !== undefined && jurisdiction !== "eu")
    throw new Error("Unsupported screenshot bucket jurisdiction");
  return [
    { binding: "SCREENSHOTS", bucket_name: bucket, ...(jurisdiction ? { jurisdiction } : {}) },
  ];
}

/** Prepare the generated Wrangler configuration without modifying the source config. */
export function configureWorker(config, env) {
  const buckets = screenshotBindings(
    env.BABLEFY_SCREENSHOT_BUCKET,
    env.BABLEFY_SCREENSHOT_JURISDICTION,
  );
  if (buckets.length && config.r2_buckets?.some((entry) => entry.binding === "SCREENSHOTS"))
    throw new Error("Duplicate SCREENSHOTS bucket");
  const name = env.BABLEFY_WORKER_NAME || config.name;
  if (typeof name !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name))
    throw new Error("Worker name must contain lowercase letters, digits and internal hyphens");
  if (env.BABLEFY_PUBLIC_ORIGIN) {
    try {
      const url = new URL(env.BABLEFY_PUBLIC_ORIGIN);
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
      if (
        url.origin !== env.BABLEFY_PUBLIC_ORIGIN ||
        url.username ||
        url.password ||
        !(url.protocol === "https:" || (local && url.protocol === "http:"))
      )
        throw new Error();
    } catch {
      throw new Error(
        "BABLEFY_PUBLIC_ORIGIN must be an HTTPS origin (HTTP is allowed for localhost)",
      );
    }
  }
  const verified = env.BABLEFY_STORAGE_LOCATION_VERIFIED;
  const location = env.BABLEFY_STORAGE_LOCATION?.trim();
  if (verified && !["true", "false"].includes(verified))
    throw new Error("Storage location verification must be true or false");
  if (verified === "true" && (!location || !/^[\p{L}\p{N} ()/.,-]{1,100}$/u.test(location)))
    throw new Error("Verified storage location must be a public location label");
  if (
    !Array.isArray(config.services) ||
    config.services.filter((service) => service.binding === "SELF").length !== 1
  )
    throw new Error("Exactly one SELF service binding is required");
  const services = config.services.map((service) =>
    service.binding === "SELF" ? { ...service, service: name } : { ...service },
  );
  const {
    BABLEFY_STORAGE_LOCATION: _location,
    BABLEFY_STORAGE_LOCATION_VERIFIED: _verified,
    BABLEFY_RELEASE_SHA: _revision,
    ...inheritedVars
  } = config.vars ?? {};
  return {
    ...config,
    ...(buckets.length ? { r2_buckets: [...(config.r2_buckets ?? []), ...buckets] } : {}),
    name,
    services,
    vars: {
      ...inheritedVars,
      ...(/^[a-f0-9]{40}$/.test(env.BABLEFY_RELEASE_SHA)
        ? { BABLEFY_RELEASE_SHA: env.BABLEFY_RELEASE_SHA }
        : {}),
      BABLEFY_DEPLOYMENT_MODE: "hosted",
      ...(env.BABLEFY_PUBLIC_ORIGIN ? { BABLEFY_PUBLIC_ORIGIN: env.BABLEFY_PUBLIC_ORIGIN } : {}),
      ...(verified === "true"
        ? { BABLEFY_STORAGE_LOCATION: location, BABLEFY_STORAGE_LOCATION_VERIFIED: "true" }
        : {}),
    },
  };
}

if (
  process.argv[1] &&
  import.meta.url === (await import("node:url")).pathToFileURL(process.argv[1]).href
) {
  const { readFileSync, writeFileSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const input = ".output/server/wrangler.json";
  const output = ".output/server/wrangler.configured.json";
  const action = process.argv[2];
  if (!["prepare", "dev", "deploy"].includes(action)) throw new Error("Use prepare, dev or deploy");
  const configured = configureWorker(JSON.parse(readFileSync(input, "utf8")), process.env);
  writeFileSync(output, `${JSON.stringify(configured, null, 2)}\n`);
  if (action !== "prepare") {
    const result = spawnSync("npx", ["--yes", "wrangler", action, "--config", output], {
      stdio: "inherit",
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  }
}
