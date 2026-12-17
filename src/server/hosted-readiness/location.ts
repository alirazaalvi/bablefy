/** Return only an operator-verified public location label; never infer a region from a preference. */
export function storageLocation(env: Record<string, string | undefined>) {
  const location = env["BABLEFY_STORAGE_LOCATION"]?.trim();
  const valid = location && /^[\p{L}\p{N} ()/.,-]{1,100}$/u.test(location);
  return env["BABLEFY_STORAGE_LOCATION_VERIFIED"] === "true" && valid
    ? { location, verified: true }
    : { location: null, verified: false };
}
