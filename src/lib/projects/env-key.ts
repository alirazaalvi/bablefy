/** An environment's identifier, as used in the API, the CLI and URLs. Mirrors the database check. */
export const ENV_KEY = /^[a-z0-9][a-z0-9_-]{0,31}$/;
/** Mirrors the database limit (create_environment). */
export const MAX_ENVIRONMENTS = 10;
