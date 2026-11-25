// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

// A SECURITY DEFINER function runs with its owner's rights and ignores row-level security, so every one that signed-in
// users may call has to decide for itself who is asking. This lists the ones whose body shows no such decision, so a new
// function cannot slip in unguarded: each has to be fixed or explained here.
describe.skipIf(!hasDb)("elevated database functions check who is asking", () => {
  const db = useDb();

  // Functions that are safe without a check, and why.
  const EXPLAINED: Record<string, string> = {
    // Membership and permission questions, used inside row-level-security policies; they reveal only a yes or no.
    "has_permission(uuid,uuid,text)": "membership question",
    "has_org_role(uuid,uuid,org_role[])": "membership question",
    "is_org_member(uuid,uuid)": "membership question",
    "can_edit_locale(uuid,uuid,uuid,text)": "permission question",
    "project_org(uuid)":
      "returns only an organization id for a project id the caller already holds",
    // Each item goes through save_translation / review_translation, which check the caller's permission themselves.
    "bulk_submit_translations(uuid[])": "delegates every item to save_translation",
    "bulk_review_translations(uuid[],text,text)": "delegates every item to review_translation",
    // Deliberately open before sign-in; pinned by the anonymous-privileges test in security-audit.test.ts.
    "password_signin_allowed(text)": "pre-login lookup, by design",
    "preview_invitation(text)": "pre-login lookup by secret token, by design",
    "sso_lookup(text)": "pre-login lookup by email domain, by design",
  };

  it("lists none that lack a check", async () => {
    const rows = await db.admin.q<{ f: string; src: string }>(`
      select p.oid::regprocedure::text as f, p.prosrc as src
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef and p.prokind = 'f'
        and has_function_privilege('authenticated', p.oid, 'execute')
        and p.prolang in (select oid from pg_language where lanname in ('plpgsql', 'sql'))`);
    const CHECK =
      /(is_org_member|has_permission|require_permission|has_org_role|auth\.uid\(\)|is_service_call|is_platform_admin|can_edit_locale|assert_quota|require_role|is_member)/;
    const unguarded = rows
      .filter((r) => !CHECK.test(r.src))
      .map((r) => r.f)
      .filter((f) => !(f in EXPLAINED))
      .sort();
    expect(unguarded).toEqual([]);
  });
});
