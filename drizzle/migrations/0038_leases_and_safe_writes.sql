-- Two protections against work being done twice or overwriting a person.
--  1. Leases: scheduled AI jobs run every minute and can outlast a minute; a lease keeps two runs from handling (and
--     paying for) the same items. A crashed run's lease simply expires.
--  2. Fill-only writes: automation that translates "untranslated" strings must never replace text a person typed while
--     the model was thinking.
create table public.job_leases (
  name text primary key,
  until timestamptz not null
);
grant all on public.job_leases to service_role;
alter table public.job_leases enable row level security;

create or replace function public.job_lease(_name text, _seconds int)
returns boolean language plpgsql security definer set search_path = public as $$
declare _n int;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  insert into public.job_leases(name, until) values (_name, now() + make_interval(secs => least(greatest(_seconds, 5), 900)))
  on conflict (name) do update set until = excluded.until where public.job_leases.until < now();
  get diagnostics _n = row_count;
  return _n > 0;
end $$;

create or replace function public.job_lease_release(_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  update public.job_leases set until = now() where name = _name;
end $$;

-- Same as system_set_translation, but only fills an empty translation; returns false when someone got there first.
create or replace function public.system_fill_translation(_key uuid, _locale text, _value text, _status public.translation_status, _source text,
  _actor uuid default null, _low_confidence boolean default false)
returns boolean language plpgsql security definer set search_path = public as $$
declare _n int;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  perform set_config('lokalize.system_change', 'on', true);
  perform set_config('lokalize.change_source', coalesce(_source, 'system'), true);
  update public.translations set value = _value, status = _status, author_id = _actor, reviewer_id = null, outdated = false,
    low_confidence = _low_confidence, self_approved = false, reject_reason = null
  where key_id = _key and locale = _locale and value = '' and status = 'untranslated';
  get diagnostics _n = row_count;
  perform set_config('lokalize.system_change', 'off', true);
  perform set_config('lokalize.change_source', 'edit', true);
  return _n > 0;
end $$;

revoke execute on function public.job_lease(text, int), public.job_lease_release(text),
  public.system_fill_translation(uuid, text, text, public.translation_status, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.job_lease(text, int), public.job_lease_release(text),
  public.system_fill_translation(uuid, text, text, public.translation_status, text, uuid, boolean) to service_role;
