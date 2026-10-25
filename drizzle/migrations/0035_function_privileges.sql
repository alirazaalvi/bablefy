-- Closes a gap: Postgres lets PUBLIC (and so the signed-out `anon` role) run every function by default, so the
-- "anon can only call three lookups" promise only held because each function happened to check membership itself.
-- Execute rights are now explicit. Signed-in users and the service role keep exactly what they could run before;
-- signed-out visitors keep only the lookups the sign-in screens need; trigger functions need no grant at all.
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as f,
           has_function_privilege('authenticated', p.oid, 'execute') as a,
           has_function_privilege('service_role', p.oid, 'execute') as s
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind in ('f', 'p') and p.prorettype <> 'trigger'::regtype
  loop
    if r.a then execute format('grant execute on function %s to authenticated', r.f); end if;
    if r.s then execute format('grant execute on function %s to service_role', r.f); end if;
  end loop;
end $$;

revoke execute on all functions in schema public from public, anon;

grant execute on function public.sso_lookup(text), public.password_signin_allowed(text), public.preview_invitation(text) to anon;

-- Functions created later start closed and are opened deliberately by their own migration.
alter default privileges revoke execute on functions from public, anon;
