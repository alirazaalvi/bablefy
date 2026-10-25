// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

// Invariants over the migrated schema. They protect every future migration, not just today's.
describe.skipIf(!hasDb)("schema security audit", () => {
  const db = useDb();
  const q = <T>(sql: string, p: unknown[] = []) => db.admin.q<T>(sql, p);

  it("lists tables without row level security", async () => {
    const rows = await q<{ t: string }>(`
      select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity order by 1`);
    console.log(
      "NO RLS:",
      rows.map((r) => r.t),
    );
    expect(rows.map((r) => r.t)).toEqual([]);
  });

  it("lists security definer functions without a fixed search_path", async () => {
    const rows = await q<{ f: string }>(`
      select p.oid::regprocedure::text as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public','auth') and p.prosecdef
        and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%') order by 1`);
    console.log(
      "NO SEARCH_PATH:",
      rows.map((r) => r.f),
    );
    expect(rows.map((r) => r.f)).toEqual([]);
  });

  it("lists functions the anonymous role can run", async () => {
    const rows = await q<{ f: string }>(`
      select p.oid::regprocedure::text as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') and p.prokind = 'f'
        and p.proname !~ '^(gin_|gtrgm|similarity|word_similarity|show_|set_limit|strict_word|unaccent)' order by 1`);
    console.log(
      "ANON CAN RUN:",
      rows.map((r) => r.f),
    );
    expect(rows.map((r) => r.f).sort()).toEqual([
      "password_signin_allowed(text)",
      "preview_invitation(text)",
      "sso_lookup(text)",
    ]);
  });

  it("lists auth-schema functions that signed-out or signed-in users can run beyond the identity helpers", async () => {
    const rows = await q<{ f: string; r: string }>(`
      select p.oid::regprocedure::text as f, r.rolname as r
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join (select rolname from pg_roles where rolname in ('anon', 'authenticated')) r
      where n.nspname = 'auth' and p.prokind = 'f' and has_function_privilege(r.rolname, p.oid, 'execute')
        and p.proname not in ('uid', 'email', 'role', 'jwt')
      order by 1, 2`);
    console.log("AUTH FUNCTIONS OPEN TO USERS:", JSON.stringify(rows));
    expect(rows).toEqual([]);
  });

  it("lists privileged functions that signed-in users can run", async () => {
    const rows = await q<{ f: string }>(`
      select p.oid::regprocedure::text as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public','auth') and has_function_privilege('authenticated', p.oid, 'execute')
        and (p.proname ~ '^(system_|admin_|ai_autopilot|ai_digest|ai_project|ai_tm_matches|ai_qa|ai_feedback|claim_|complete_|record_|rate_limit|mfa_|authenticate_|create_email|confirm_email|mark_verified|register_user|find_credentials|start_session|rotate_refresh|revoke_token|revoke_all|set_password|create_reset|consume_reset|attempts_|record_attempt)')
      order by 1`);
    console.log(
      "AUTHENTICATED CAN RUN PRIVILEGED:",
      rows.map((r) => r.f),
    );
    expect(rows.map((r) => r.f)).toEqual([]);
  });

  it("lists org-scoped tables lacking a policy that restricts reads to members", async () => {
    const rows = await q<{ t: string }>(`
      select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped)
        and has_table_privilege('authenticated', c.oid, 'select')
        and not exists (select 1 from pg_policy pol where pol.polrelid = c.oid and pol.polcmd in ('r','*'))
      order by 1`);
    console.log(
      "ORG TABLES WITHOUT SELECT POLICY:",
      rows.map((r) => r.t),
    );
    expect(rows.map((r) => r.t)).toEqual([]);
  });

  it("lists secret columns that signed-in users can read or write", async () => {
    const rows = await q<{ t: string; c: string; p: string }>(`
      select table_name as t, column_name as c, privilege_type as p from information_schema.column_privileges
      where grantee = 'authenticated' and table_schema = 'public'
        and column_name ~ '(secret|token_hash|key_hash|ciphertext|password)' and column_name <> 'secret_last4'
      order by 1, 2`);
    console.log("SECRET COLUMN PRIVILEGES:", rows);
    expect(rows).toEqual([]);
  });

  it("lists tables where signed-in users hold broad write grants without row policies for that command", async () => {
    const rows = await q<{ t: string; cmd: string }>(`
      select c.relname as t, cmd.cmd from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join (values ('insert','a'),('update','w'),('delete','d')) as cmd(cmd, code)
      where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, cmd.cmd)
        and not exists (select 1 from pg_policy pol where pol.polrelid = c.oid and pol.polcmd in (cmd.code, '*'))
      order by 1, 2`);
    console.log("WRITE GRANT WITHOUT POLICY:", rows);
    expect(rows).toEqual([]);
  });

  it("keeps signed-out visitors out of data functions, but not out of the sign-in lookups", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const anon = await db.anon();
    for (const call of [
      "select public.search_workspace($1, 'a')",
      "select public.dashboard_kpis($1, null, 'production')",
      "select public.glossary_terms_for($1, 'es', 'x')",
      "select public.list_keys($1, 'production')",
      "select public.has_permission($1, $1, 'org.manage')",
      "select public.is_org_member($1, $1)",
    ])
      expect(await anon.err(call, [org])).toMatch(/permission denied|does not exist/);
    expect(await anon.err("select public.password_signin_allowed('a@b.co')")).toBeNull();
    expect(await anon.err("select public.preview_invitation('nope')")).toBeNull();
    expect(await anon.err("select public.sso_lookup('a@b.co')")).toBeNull();
    const o = await db.as(owner);
    expect(await o.err("select public.is_org_member($1, $2)", [org, owner])).toBeNull();
  });

  it("lists definer functions that users can run without any identity or permission check", async () => {
    const rows = await q<{ f: string }>(`
      select p.oid::regprocedure::text as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef and p.prorettype <> 'trigger'::regtype
        and has_function_privilege('authenticated', p.oid, 'execute')
        and p.prosrc !~ '(auth\\.uid\\(\\)|is_org_member|has_permission|require_permission|is_service_call|has_org_role|can_edit_locale|require_platform|auth\\.role\\(\\))'
      order by 1`);
    // Reviewed one by one:
    //  - bulk_* only loop over review_translation / save_translation, which check permissions themselves.
    //  - has_permission, is_org_member, has_org_role, can_edit_locale and project_org are the helpers row policies call; they
    //    take the user id as an argument, so a signed-in user could ask "is user X in org Y" if they already know both
    //    unguessable UUIDs. They cannot be restricted without breaking policies and definer functions that check other users.
    //  - the three anonymous lookups answer questions about a domain, an email's SSO policy or an invitation token.
    const reviewed = new Set([
      "bulk_review_translations(uuid[],text,text)",
      "bulk_submit_translations(uuid[])",
      "can_edit_locale(uuid,uuid,uuid,text)",
      "has_org_role(uuid,uuid,org_role[])",
      "has_permission(uuid,uuid,text)",
      "is_org_member(uuid,uuid)",
      "project_org(uuid)",
      "password_signin_allowed(text)",
      "preview_invitation(text)",
      "sso_lookup(text)",
    ]);
    expect(rows.map((r) => r.f).filter((f) => !reviewed.has(f))).toEqual([]);
  });

  it("lists read policies on org-scoped tables that do not tie the row to the caller's membership", async () => {
    const rows = await q<{ t: string; policy: string; qual: string }>(`
      select c.relname as t, pol.polname as policy, pg_get_expr(pol.polqual, pol.polrelid) as qual
      from pg_policy pol join pg_class c on c.oid = pol.polrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and pol.polcmd in ('r', '*')
        and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped)
        and (pg_get_expr(pol.polqual, pol.polrelid) is null
          or pg_get_expr(pol.polqual, pol.polrelid) !~ '(is_org_member|has_permission|has_org_role|my_org_ids|auth\\.uid)')
      order by 1, 2`);
    console.log("WEAK READ POLICIES:", JSON.stringify(rows));
    expect(rows).toEqual([]);
  });

  it("lists write policies on org-scoped tables whose check does not constrain org_id to the caller's organizations", async () => {
    const rows = await q<{ t: string; policy: string; chk: string | null; qual: string | null }>(`
      select c.relname as t, pol.polname as policy,
             pg_get_expr(pol.polwithcheck, pol.polrelid) as chk, pg_get_expr(pol.polqual, pol.polrelid) as qual
      from pg_policy pol join pg_class c on c.oid = pol.polrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and pol.polcmd in ('a', 'w', '*')
        and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped)
        and coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), pg_get_expr(pol.polqual, pol.polrelid), '') !~ '(is_org_member|has_permission|has_org_role|my_org_ids|auth\\.uid)'
      order by 1, 2`);
    console.log("WEAK WRITE POLICIES:", JSON.stringify(rows));
    expect(rows).toEqual([]);
  });
});

describe.skipIf(!hasDb)("size limits and pattern safety", () => {
  const db = useDb();
  it("refuses oversize text and back-referencing QA patterns", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es']) as id",
      [org],
    );
    const big = (n: number) => "x".repeat(n);
    expect(
      await o.err(
        "insert into public.keys(org_id, project_id, name, source_text) values ($1,$2,'a',$3)",
        [org, project, big(100_001)],
      ),
    ).toMatch(/keys_source_text_len/);
    expect(
      await o.err(
        "insert into public.keys(org_id, project_id, name, context) values ($1,$2,'b',$3)",
        [org, project, big(5001)],
      ),
    ).toMatch(/keys_context_len/);
    expect(
      await o.err("insert into public.keys(org_id, project_id, name, tags) values ($1,$2,'c',$3)", [
        org,
        project,
        Array.from({ length: 51 }, (_, i) => `t${i}`),
      ]),
    ).toMatch(/keys_tags_len/);
    expect(
      await o.err(
        "insert into public.keys(org_id, project_id, name, source_text) values ($1,$2,'ok',$3)",
        [org, project, big(100_000)],
      ),
    ).toBeNull();
    const [{ id: key }] = await o.q<{ id: string }>("select id from public.keys where name = 'ok'");
    expect(
      await o.err("select public.save_translation($1,'es',$2,null,false)", [key, big(100_001)]),
    ).toMatch(/translations_value_len/);
    expect(
      await o.err(
        "insert into public.qa_rules(org_id, name, kind, pattern) values ($1,'r','forbidden_regex','(a+)\\1')",
        [org],
      ),
    ).toMatch(/Back-references/);
    expect(
      await o.err(
        "insert into public.qa_rules(org_id, name, kind, pattern) values ($1,'r','forbidden_regex','a{2,5}b')",
        [org],
      ),
    ).toBeNull();
  });
});
