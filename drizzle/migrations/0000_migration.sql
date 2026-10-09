create type public.org_role as enum ('owner','admin','manager','translator','reviewer','viewer');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now()
);
grant select, insert, update on public.profiles to authenticated;
grant all on public.profiles to service_role;
alter table public.profiles enable row level security;

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  region text not null default 'EU (Frankfurt)',
  plan text not null default 'Starter',
  created_by uuid not null,
  created_at timestamptz not null default now()
);
grant select, update, delete on public.organizations to authenticated;
grant all on public.organizations to service_role;
alter table public.organizations enable row level security;

create table public.organization_members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null,
  role public.org_role not null default 'viewer',
  created_at timestamptz not null default now(),
  unique (org_id, user_id)
);
grant select, insert, update, delete on public.organization_members to authenticated;
grant all on public.organization_members to service_role;
alter table public.organization_members enable row level security;

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 80),
  repo text not null default '',
  format text not null default 'JSON · ICU',
  key_count integer not null default 0,
  locale_count integer not null default 1,
  progress integer not null default 0 check (progress between 0 and 100),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.projects(org_id);
grant select, insert, update, delete on public.projects to authenticated;
grant all on public.projects to service_role;
alter table public.projects enable row level security;

create or replace function public.is_org_member(_org uuid, _user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organization_members where org_id = _org and user_id = _user)
$$;

create or replace function public.has_org_role(_org uuid, _user uuid, _roles public.org_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organization_members where org_id = _org and user_id = _user and role = any(_roles))
$$;

create or replace function public.create_organization(_name text, _region text default 'EU (Frankfurt)')
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  insert into public.organizations(name, region, created_by) values (trim(_name), coalesce(_region,'EU (Frankfurt)'), auth.uid()) returning id into _id;
  insert into public.organization_members(org_id, user_id, role) values (_id, auth.uid(), 'owner');
  return _id;
end $$;
revoke execute on function public.create_organization(text, text) from public, anon;
grant execute on function public.create_organization(text, text) to authenticated;

create policy "own profile read" on public.profiles for select to authenticated using (id = auth.uid() or exists (
  select 1 from public.organization_members a join public.organization_members b on a.org_id = b.org_id
  where a.user_id = auth.uid() and b.user_id = profiles.id));
create policy "own profile insert" on public.profiles for insert to authenticated with check (id = auth.uid());
create policy "own profile update" on public.profiles for update to authenticated using (id = auth.uid());

create policy "members read org" on public.organizations for select to authenticated using (public.is_org_member(id, auth.uid()));
create policy "admins update org" on public.organizations for update to authenticated using (public.has_org_role(id, auth.uid(), array['owner','admin']::public.org_role[]));
create policy "owners delete org" on public.organizations for delete to authenticated using (public.has_org_role(id, auth.uid(), array['owner']::public.org_role[]));

create policy "members read members" on public.organization_members for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "admins add members" on public.organization_members for insert to authenticated with check (public.has_org_role(org_id, auth.uid(), array['owner','admin']::public.org_role[]) and role <> 'owner');
create policy "admins update members" on public.organization_members for update to authenticated using (public.has_org_role(org_id, auth.uid(), array['owner','admin']::public.org_role[]) and user_id <> auth.uid());
create policy "admins remove members" on public.organization_members for delete to authenticated using (public.has_org_role(org_id, auth.uid(), array['owner','admin']::public.org_role[]) and user_id <> auth.uid());

create policy "members read projects" on public.projects for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "managers create projects" on public.projects for insert to authenticated with check (public.has_org_role(org_id, auth.uid(), array['owner','admin','manager']::public.org_role[]));
create policy "managers update projects" on public.projects for update to authenticated using (public.has_org_role(org_id, auth.uid(), array['owner','admin','manager']::public.org_role[]));
create policy "managers delete projects" on public.projects for delete to authenticated using (public.has_org_role(org_id, auth.uid(), array['owner','admin','manager']::public.org_role[]));

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, display_name) values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();