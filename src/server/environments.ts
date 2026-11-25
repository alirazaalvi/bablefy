/**
 * The organization's default environment: what background work and unqualified requests act on. Takes any
 * supabase-style client; the organization is filtered explicitly because service-role clients bypass row security.
 */
export async function defaultEnvironment(db: unknown, orgId: string): Promise<string> {
  const { data, error } = await (db as Db)
    .from("environments")
    .select("key")
    .eq("org_id", orgId)
    .eq("is_default", true)
    .maybeSingle();
  if (error) throw new Error(`Loading the default environment failed: ${error.message}`);
  return data?.key ?? "production";
}

interface Db {
  from(table: string): {
    select(columns: string): {
      eq(
        column: string,
        value: unknown,
      ): {
        eq(
          column: string,
          value: unknown,
        ): {
          maybeSingle(): PromiseLike<{
            data: { key: string } | null;
            error: { message: string } | null;
          }>;
        };
      };
    };
  };
}
