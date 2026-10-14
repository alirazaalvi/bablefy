-- Supports CNT-14 and DASH-5: read policies evaluate membership once per query instead of once per row.
-- is_org_member(org_id, auth.uid()) is a function call per scanned row; an uncorrelated IN (subselect) is
-- planned as a hashed subplan, which keeps 1M-row scans under RLS fast. Behavior is unchanged: a member
-- can read exactly the rows of the organizations they belong to.

create or replace function public.my_org_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select org_id from public.organization_members where user_id = auth.uid()
$$;
revoke execute on function public.my_org_ids() from public, anon;
grant execute on function public.my_org_ids() to authenticated;

do $$
declare p record;
begin
  for p in
    select schemaname, tablename, policyname, qual from pg_policies
    where schemaname = 'public' and cmd = 'SELECT' and qual like '%is_org_member(org_id, auth.uid())%'
  loop
    execute format('alter policy %I on %I.%I using (%s)', p.policyname, p.schemaname, p.tablename,
      replace(p.qual, 'is_org_member(org_id, auth.uid())', '(org_id in (select public.my_org_ids()))'));
  end loop;
end $$;
