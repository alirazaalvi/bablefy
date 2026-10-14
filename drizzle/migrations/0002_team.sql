-- Implements TEAM-1..TEAM-8 (openspec/changes/lokalize-platform-foundation/specs/team-management).

alter table public.organization_members add column last_active_at timestamptz;
alter table public.organizations add column restrict_language_pairs boolean not null default false;

-- Membership writes only happen through the RPCs below (create_organization, accept_invitation, ...).
drop policy "admins add members" on public.organization_members;
drop policy "admins update members" on public.organization_members;
drop policy "admins remove members" on public.organization_members;
revoke insert, update, delete on public.organization_members from authenticated;

create or replace function public.guard_last_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'owner'
     and (tg_op = 'DELETE' or new.role <> 'owner')
     and exists (select 1 from public.organizations where id = old.org_id)
     and not exists (select 1 from public.organization_members where org_id = old.org_id and role = 'owner' and id <> old.id)
  then
    raise exception 'Cannot remove the last owner of an organization';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger guard_last_owner before update of role or delete on public.organization_members
  for each row execute function public.guard_last_owner();

-- Directory (TEAM-1) -------------------------------------------------------
create or replace function public.list_members(_org uuid)
returns table (user_id uuid, display_name text, email text, role public.org_role, last_active_at timestamptz, joined_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Not a member of this organization'; end if;
  return query
    select m.user_id, p.display_name, u.email::text, m.role, m.last_active_at, m.created_at
    from public.organization_members m
    join auth.users u on u.id = m.user_id
    left join public.profiles p on p.id = m.user_id
    where m.org_id = _org
    order by m.created_at;
end $$;
revoke execute on function public.list_members(uuid) from public, anon;
grant execute on function public.list_members(uuid) to authenticated;

create or replace function public.touch_last_active(_org uuid)
returns void language sql security definer set search_path = public as $$
  update public.organization_members set last_active_at = now()
  where org_id = _org and user_id = auth.uid()
    and (last_active_at is null or last_active_at < now() - interval '5 minutes')
$$;
revoke execute on function public.touch_last_active(uuid) from public, anon;
grant execute on function public.touch_last_active(uuid) to authenticated;

-- Invitations (TEAM-2..TEAM-4) ---------------------------------------------
create type public.invitation_status as enum ('pending', 'accepted', 'revoked', 'expired');

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  email text not null,
  role public.org_role not null check (role <> 'owner'),
  status public.invitation_status not null default 'pending',
  token_hash text not null unique,
  expires_at timestamptz not null,
  invited_by uuid not null,
  accepted_by uuid,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index invitations_one_pending on public.invitations(org_id, email) where status = 'pending';
create index on public.invitations(org_id);
revoke all on public.invitations from authenticated;
grant select (id, org_id, email, role, status, expires_at, invited_by, accepted_by, accepted_at, created_at) on public.invitations to authenticated;
grant all on public.invitations to service_role;
alter table public.invitations enable row level security;
create policy "team managers read invitations" on public.invitations for select to authenticated
  using (public.has_permission(org_id, auth.uid(), 'team.manage'));

create or replace function public.hash_token(_token text)
returns text language sql immutable as $$ select encode(sha256(convert_to(_token, 'UTF8')), 'hex') $$;

create or replace function public.new_token()
returns text language sql volatile as $$ select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') $$;

create or replace function public.require_permission(_org uuid, _perm text)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_permission(_org, auth.uid(), _perm) then
    raise exception 'Missing permission %', _perm using errcode = '42501';
  end if;
end $$;
revoke execute on function public.require_permission(uuid, text) from public, anon;
grant execute on function public.require_permission(uuid, text) to authenticated;

create or replace function public.create_invitation(_org uuid, _email text, _role public.org_role)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _e text := lower(btrim(_email)); _tok text := public.new_token(); _id uuid; _exp timestamptz := now() + interval '7 days';
begin
  perform public.require_permission(_org, 'team.manage');
  if _e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Invalid email address'; end if;
  if _role = 'owner' then raise exception 'Owner cannot be invited; transfer ownership instead'; end if;
  if exists (select 1 from public.organization_members m join auth.users u on u.id = m.user_id where m.org_id = _org and lower(u.email) = _e) then
    raise exception 'That person is already a member';
  end if;
  update public.invitations set status = 'expired' where org_id = _org and email = _e and status = 'pending' and expires_at < now();
  if exists (select 1 from public.invitations where org_id = _org and email = _e and status = 'pending') then
    raise exception 'A pending invitation already exists for this email';
  end if;
  insert into public.invitations(org_id, email, role, token_hash, expires_at, invited_by)
  values (_org, _e, _role, public.hash_token(_tok), _exp, auth.uid()) returning id into _id;
  return jsonb_build_object('id', _id, 'token', _tok, 'expires_at', _exp, 'email', _e);
end $$;

create or replace function public.resend_invitation(_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _inv public.invitations; _tok text := public.new_token(); _exp timestamptz := now() + interval '7 days';
begin
  select * into _inv from public.invitations where id = _id;
  if not found then raise exception 'Invitation not found'; end if;
  perform public.require_permission(_inv.org_id, 'team.manage');
  if _inv.status not in ('pending', 'expired') then raise exception 'Only pending invitations can be resent'; end if;
  update public.invitations set token_hash = public.hash_token(_tok), expires_at = _exp, status = 'pending' where id = _id;
  return jsonb_build_object('id', _id, 'token', _tok, 'expires_at', _exp, 'email', _inv.email);
end $$;

create or replace function public.revoke_invitation(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _org uuid;
begin
  select org_id into _org from public.invitations where id = _id;
  if _org is null then raise exception 'Invitation not found'; end if;
  perform public.require_permission(_org, 'team.manage');
  update public.invitations set status = 'revoked' where id = _id and status = 'pending';
end $$;

create or replace function public.accept_invitation(_token text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _inv public.invitations;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into _inv from public.invitations where token_hash = public.hash_token(_token) for update;
  if not found then raise exception 'Invitation not found'; end if;
  if _inv.status = 'revoked' then raise exception 'This invitation has been revoked'; end if;
  if _inv.status = 'accepted' then raise exception 'This invitation was already accepted'; end if;
  if _inv.status = 'expired' or _inv.expires_at < now() then raise exception 'This invitation has expired'; end if;
  if lower(auth.email()) is distinct from _inv.email then raise exception 'This invitation was sent to a different email address'; end if;
  insert into public.organization_members(org_id, user_id, role) values (_inv.org_id, auth.uid(), _inv.role);
  update public.invitations set status = 'accepted', accepted_by = auth.uid(), accepted_at = now() where id = _inv.id;
  return _inv.org_id;
end $$;

-- Role changes, removal, transfer (TEAM-5..TEAM-7) -------------------------
create or replace function public.change_member_role(_org uuid, _user uuid, _role public.org_role)
returns void language plpgsql security definer set search_path = public as $$
declare _caller public.org_role; _target public.org_role;
begin
  perform public.require_permission(_org, 'team.manage');
  if _user = auth.uid() then raise exception 'You cannot change your own role'; end if;
  select role into _caller from public.organization_members where org_id = _org and user_id = auth.uid();
  select role into _target from public.organization_members where org_id = _org and user_id = _user;
  if _target is null then raise exception 'Not a member of this organization'; end if;
  if (_role = 'owner' or _target = 'owner') and _caller <> 'owner' then
    raise exception 'Only an owner can grant or change the owner role';
  end if;
  update public.organization_members set role = _role where org_id = _org and user_id = _user;
end $$;

create or replace function public.remove_member(_org uuid, _user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _caller public.org_role; _target public.org_role;
begin
  perform public.require_permission(_org, 'team.manage');
  if _user = auth.uid() then raise exception 'Use leave_organization to leave the organization'; end if;
  select role into _caller from public.organization_members where org_id = _org and user_id = auth.uid();
  select role into _target from public.organization_members where org_id = _org and user_id = _user;
  if _target is null then raise exception 'Not a member of this organization'; end if;
  if _target = 'owner' and _caller <> 'owner' then raise exception 'Only an owner can remove an owner'; end if;
  delete from public.organization_members where org_id = _org and user_id = _user;
end $$;

create or replace function public.leave_organization(_org uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.organization_members where org_id = _org and user_id = auth.uid();
  if not found then raise exception 'Not a member of this organization'; end if;
end $$;

create or replace function public.transfer_ownership(_org uuid, _to uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_org_role(_org, auth.uid(), array['owner']::public.org_role[]) then
    raise exception 'Only an owner can transfer ownership';
  end if;
  if _to = auth.uid() or not public.is_org_member(_org, _to) then
    raise exception 'The new owner must be another member of the organization';
  end if;
  update public.organization_members set role = 'owner' where org_id = _org and user_id = _to;
  update public.organization_members set role = 'admin' where org_id = _org and user_id = auth.uid();
end $$;

revoke execute on function public.create_invitation(uuid, text, public.org_role), public.resend_invitation(uuid), public.revoke_invitation(uuid),
  public.accept_invitation(text), public.change_member_role(uuid, uuid, public.org_role), public.remove_member(uuid, uuid),
  public.leave_organization(uuid), public.transfer_ownership(uuid, uuid) from public, anon;
grant execute on function public.create_invitation(uuid, text, public.org_role), public.resend_invitation(uuid), public.revoke_invitation(uuid),
  public.accept_invitation(text), public.change_member_role(uuid, uuid, public.org_role), public.remove_member(uuid, uuid),
  public.leave_organization(uuid), public.transfer_ownership(uuid, uuid) to authenticated;

-- Language assignments (TEAM-8) --------------------------------------------
create table public.language_assignments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null,
  source_locale text not null,
  target_locale text not null,
  created_at timestamptz not null default now(),
  unique (project_id, user_id, source_locale, target_locale)
);
create index on public.language_assignments(org_id, user_id);
grant select, insert, update, delete on public.language_assignments to authenticated;
grant all on public.language_assignments to service_role;
alter table public.language_assignments enable row level security;
create policy "members read assignments" on public.language_assignments for select to authenticated
  using (public.is_org_member(org_id, auth.uid()));
create policy "team managers write assignments" on public.language_assignments for all to authenticated
  using (public.has_permission(org_id, auth.uid(), 'team.manage'))
  with check (
    public.has_permission(org_id, auth.uid(), 'team.manage')
    and public.is_org_member(org_id, user_id)
    and exists (select 1 from public.projects p where p.id = project_id and p.org_id = language_assignments.org_id)
  );

create or replace function public.drop_member_assignments()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.language_assignments where org_id = old.org_id and user_id = old.user_id;
  return old;
end $$;
create trigger drop_member_assignments after delete on public.organization_members
  for each row execute function public.drop_member_assignments();

create or replace function public.can_edit_locale(_org uuid, _user uuid, _project uuid, _target text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case m.role
      when 'viewer' then false
      when 'owner' then true
      when 'admin' then true
      when 'manager' then true
      else (not o.restrict_language_pairs) or exists (
        select 1 from public.language_assignments a
        where a.org_id = _org and a.project_id = _project and a.user_id = _user and a.target_locale = _target)
    end
    from public.organization_members m join public.organizations o on o.id = m.org_id
    where m.org_id = _org and m.user_id = _user
  ), false)
$$;
grant execute on function public.can_edit_locale(uuid, uuid, uuid, text) to authenticated;
