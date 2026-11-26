-- Screenshot rows may only name files of their own organization, and deleting a row (directly, or with its string,
-- project or organization) queues the file for removal from object storage.
alter table public.key_assets add constraint key_assets_path_in_org
  check (starts_with(path, org_id::text || '/' || project_id::text || '/' || key_id::text || '/')) not valid;

create table public.asset_trash (
  path text primary key,
  created_at timestamptz not null default now()
);
grant all on public.asset_trash to service_role;
alter table public.asset_trash enable row level security;

create or replace function public.trash_asset()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.asset_trash(path) values (old.path) on conflict do nothing;
  return null;
end $$;
revoke execute on function public.trash_asset() from public, anon, authenticated;
create trigger trash_asset after delete on public.key_assets
  for each row execute function public.trash_asset();
