// What is removed from anything sent to a monitoring service: credentials, tokens and email addresses, and the row
// values Postgres quotes in its messages.
const RULES: [RegExp, string][] = [
  [/\b(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@/gi, "$1<secret>@"],
  [/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer <secret>"],
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "<token>"],
  [/\b(?:lk|bd)_[a-f0-9]{8}_[A-Za-z0-9]+/g, "<key>"],
  [/\b(?:whsec|sk|sk-ant|ghp|gho|github_pat|npg)[_-][A-Za-z0-9_-]{8,}/g, "<secret>"],
  [/([?&](?:token|key|code|secret|password)=)[^&\s"']+/gi, "$1<redacted>"],
  [/\b(InstrumentationKey=)[^;\s]+/gi, "$1<redacted>"],
  [/Key \(([^)]*)\)=\(.*?\)/g, "Key ($1)=(<redacted>)"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>"],
];

export const MAX_TEXT = 8000;

export function redact(text: string): string {
  let out = String(text).slice(0, MAX_TEXT * 2);
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement);
  return out.slice(0, MAX_TEXT);
}

/** A log argument as text. `details` and `hint` of a database error can quote customer rows, so they are left out. */
export function toText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try {
    return (
      JSON.stringify(value, (k, v) => (k === "details" || k === "hint" ? undefined : v)) ??
      String(value)
    );
  } catch {
    return String(value);
  }
}
