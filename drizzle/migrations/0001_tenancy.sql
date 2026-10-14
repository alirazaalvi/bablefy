-- Implements TEN-1..TEN-4, TEN-7..TEN-9 (openspec/changes/lokalize-platform-foundation/specs/tenancy-access).
-- Authorization decision: docs/adr/0001-authorization-enforced-in-sql.md

-- Permission catalog -------------------------------------------------------
create table public.permissions (
  key text primary key,
  description text not null
);
insert into public.permissions(key, description) values
  ('billing.manage', 'Manage plan and billing'),
  ('sso.manage', 'Configure single sign-on'),
  ('org.manage', 'Rename the organization and manage settings'),
  ('projects.create', 'Create projects'),
  ('projects.configure', 'Edit, archive and configure projects'),
  ('keys.manage', 'Create, edit and delete keys'),
  ('translations.edit', 'Edit translation text'),
  ('translations.approve', 'Approve or reject translations'),
  ('translations.ai', 'Run AI translation'),
  ('files.import', 'Import files'),
  ('files.export', 'Export files'),
  ('glossary.manage', 'Manage glossary and translation memory'),
  ('audit.read', 'Read the audit log'),
  ('team.manage', 'Invite, change roles and remove members');
grant select on public.permissions to authenticated;
grant all on public.permissions to service_role;

create or replace function public.default_role_permission(_role public.org_role, _perm text)
returns boolean language sql immutable as $$
  select case _role
    when 'owner' then true
    when 'admin' then _perm not in ('billing.manage', 'sso.manage')
    when 'manager' then _perm in ('projects.create','projects.configure','keys.manage','translations.edit','translations.approve','translations.ai','files.import','files.export','glossary.manage')
    when 'translator' then _perm in ('translations.edit','translations.ai','files.export')
    when 'reviewer' then _perm in ('translations.approve','files.export')
    when 'viewer' then _perm in ('files.export')
  end
$$;

create table public.role_permissions (
  org_id uuid not null references public.organizations(id) on delete cascade,
  role public.org_role not null,
  permission text not null references public.permissions(key),
  allowed boolean not null default false,
  primary key (org_id, role, permission)
);
grant select, update on public.role_permissions to authenticated;
grant all on public.role_permissions to service_role;
alter table public.role_permissions enable row level security;

create policy "members read matrix" on public.role_permissions for select to authenticated
  using (public.is_org_member(org_id, auth.uid()));
create policy "admins edit matrix" on public.role_permissions for update to authenticated
  using (public.has_org_role(org_id, auth.uid(), array['owner','admin']::public.org_role[]))
  with check (public.has_org_role(org_id, auth.uid(), array['owner','admin']::public.org_role[]));

create or replace function public.guard_role_permission_update()
returns trigger language plpgsql as $$
begin
  if new.org_id <> old.org_id or new.role <> old.role or new.permission <> old.permission then
    raise exception 'only the allowed flag of a permission can change';
  end if;
  if old.role = 'owner' and new.allowed is distinct from old.allowed then
    raise exception 'owner permissions are immutable';
  end if;
  return new;
end $$;
create trigger guard_role_permission_update before update on public.role_permissions
  for each row execute function public.guard_role_permission_update();

create or replace function public.seed_org_permissions(_org uuid)
returns void language sql security definer set search_path = public as $$
  insert into public.role_permissions(org_id, role, permission, allowed)
  select _org, r, p.key, public.default_role_permission(r, p.key)
  from unnest(enum_range(null::public.org_role)) as r cross join public.permissions p
  on conflict do nothing
$$;
revoke execute on function public.seed_org_permissions(uuid) from public, anon, authenticated;

create or replace function public.on_organization_created()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.seed_org_permissions(new.id);
  return new;
end $$;
create trigger on_organization_created after insert on public.organizations
  for each row execute function public.on_organization_created();

select public.seed_org_permissions(id) from public.organizations;

create or replace function public.has_permission(_org uuid, _user uuid, _perm text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.organization_members m
    left join public.role_permissions rp on rp.org_id = m.org_id and rp.role = m.role and rp.permission = _perm
    where m.org_id = _org and m.user_id = _user and (m.role = 'owner' or coalesce(rp.allowed, false))
  )
$$;
grant execute on function public.has_permission(uuid, uuid, text) to authenticated;

-- Organization guards -------------------------------------------------------
alter table public.organizations
  add constraint organizations_region_check
  check (region in ('EU (Frankfurt)', 'US (Virginia)', 'APAC (Singapore)')) not valid;

create or replace function public.guard_organization_update()
returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then
    if new.region is distinct from old.region then
      raise exception 'region cannot be changed after creation';
    end if;
    if new.plan is distinct from old.plan then
      raise exception 'plan can only be changed by the service role';
    end if;
    if new.id <> old.id or new.created_by <> old.created_by then
      raise exception 'immutable column';
    end if;
  end if;
  new.name := btrim(new.name);
  return new;
end $$;
create trigger guard_organization_update before update on public.organizations
  for each row execute function public.guard_organization_update();

create or replace function public.create_organization(_name text, _region text default 'EU (Frankfurt)')
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  _region := coalesce(_region, 'EU (Frankfurt)');
  if _region not in ('EU (Frankfurt)', 'US (Virginia)', 'APAC (Singapore)') then
    raise exception 'Invalid region: %', _region;
  end if;
  insert into public.organizations(name, region, created_by) values (btrim(_name), _region, auth.uid()) returning id into _id;
  insert into public.organization_members(org_id, user_id, role) values (_id, auth.uid(), 'owner');
  return _id;
end $$;

-- Deletion only through the confirmed RPC (TEN-8).
drop policy "owners delete org" on public.organizations;
revoke delete on public.organizations from authenticated;

create or replace function public.delete_organization(_org uuid, _confirm text)
returns void language plpgsql security definer set search_path = public as $$
declare _name text;
begin
  if not public.has_org_role(_org, auth.uid(), array['owner']::public.org_role[]) then
    raise exception 'Only an owner can delete the organization';
  end if;
  select name into _name from public.organizations where id = _org;
  if _confirm is distinct from _name then
    raise exception 'Confirmation does not match the organization name';
  end if;
  if to_regclass('storage.objects') is not null then
    execute 'delete from storage.objects where (storage.foldername(name))[1] = $1' using _org::text;
  end if;
  delete from public.organizations where id = _org;
end $$;
revoke execute on function public.delete_organization(uuid, text) from public, anon;
grant execute on function public.delete_organization(uuid, text) to authenticated;
