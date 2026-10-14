// Creating workflow triggers needs the service role because their signing secrets are stored encrypted (AIW-7).
type Result<T = unknown> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
export interface UserClient {
  from(t: string): {
    select(c: string): {
      eq(c: string, v: unknown): { maybeSingle(): Result<Record<string, string>> };
    };
  };
  rpc(n: string, a: Record<string, unknown>): Result<boolean>;
}
export interface AdminClient {
  from(t: string): {
    insert(row: Record<string, unknown>): {
      select(c: string): { single(): Result<{ id: string }> };
    };
  };
}

export type TriggerKind = "webhook" | "repo_push" | "schedule";
export interface ScheduleConfig {
  every: "hourly" | "daily";
  hour?: number;
}

export function validateSchedule(c: Partial<ScheduleConfig>): string | null {
  if (c.every !== "hourly" && c.every !== "daily") return "Choose hourly or daily.";
  if (
    c.every === "daily" &&
    c.hour !== undefined &&
    (!Number.isInteger(c.hour) || c.hour < 0 || c.hour > 23)
  )
    return "Hour must be between 0 and 23 (UTC).";
  return null;
}

const randomSecret = () =>
  "whsec_" +
  [...crypto.getRandomValues(new Uint8Array(24))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

export async function createTrigger(
  deps: {
    supabase: UserClient;
    admin: AdminClient;
    userId: string;
    encrypt: (s: string) => Promise<string>;
    secret?: () => string;
  },
  input: { workflowId: string; kind: TriggerKind; config?: Partial<ScheduleConfig> },
): Promise<{ id: string; secret: string | null }> {
  const { data: wf } = await deps.supabase
    .from("workflows")
    .select("org_id")
    .eq("id", input.workflowId)
    .maybeSingle();
  if (!wf) throw new Error("Workflow not found");
  const allowed = await deps.supabase.rpc("has_permission", {
    _org: wf["org_id"],
    _user: deps.userId,
    _perm: "projects.configure",
  });
  if (!allowed.data) throw new Error("You do not have permission to change workflow triggers.");
  if (input.kind === "schedule") {
    const problem = validateSchedule(input.config ?? {});
    if (problem) throw new Error(problem);
  }
  const secret = input.kind === "schedule" ? null : (deps.secret ?? randomSecret)();
  const { data, error } = await deps.admin
    .from("workflow_triggers")
    .insert({
      org_id: wf["org_id"],
      workflow_id: input.workflowId,
      kind: input.kind,
      config: input.kind === "schedule" ? input.config : {},
      secret_ciphertext: secret ? await deps.encrypt(secret) : null,
    })
    .select("id")
    .single();
  if (error || !data) throw new Error("Could not create the trigger");
  return { id: data.id, secret };
}
