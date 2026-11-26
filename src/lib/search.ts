// Parameters that let a link open a page already filtered. The router parses "true" into a boolean, a link built
// from a stored notification passes the string: both are accepted.
const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);
export const isOn = (v: unknown) => v === true || v === "true";
export const param = <K extends string>(name: K, value: unknown) =>
  (text(value) ? { [name]: text(value) } : {}) as Partial<Record<K, string>>;

export const queueSearch = (
  s: Record<string, unknown>,
): { project?: string; locale?: string; env?: string; outdated?: boolean } => ({
  ...param("project", s["project"]),
  ...param("locale", s["locale"]),
  ...param("env", s["env"]),
  ...(isOn(s["outdated"]) ? { outdated: true } : {}),
});

export const workflowSearch = (s: Record<string, unknown>): { project?: string; run?: string } => ({
  ...param("project", s["project"]),
  ...param("run", s["run"]),
});

/** A stored link such as "/review?project=…&outdated=true" as a route and its parameters. */
export function linkTarget(link: string) {
  const [to, query] = link.split("?");
  return { to, ...(query ? { search: Object.fromEntries(new URLSearchParams(query)) } : {}) };
}
