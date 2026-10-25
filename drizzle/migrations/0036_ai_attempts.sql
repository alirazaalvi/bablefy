-- Stops one bad item from stalling the autopilot: failed items are noted, skipped for a day (or until their text
-- changes), and the rest of the project carries on. The weekly digest backs off the same way.
create table public.ai_attempts (
  translation_id uuid not null references public.translations(id) on delete cascade,
  kind text not null check (kind in ('translate', 'review')),
  value text not null default '',
  attempts int not null default 0,
  last_error text,
  updated_at timestamptz not null default now(),
  primary key (translation_id, kind)
);
grant all on public.ai_attempts to service_role;
alter table public.ai_attempts enable row level security;

create or replace function public.ai_note_failure(_translation uuid, _kind text, _value text, _error text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  insert into public.ai_attempts(translation_id, kind, value, attempts, last_error)
  values (_translation, _kind, coalesce(_value, ''), 1, left(coalesce(_error, ''), 300))
  on conflict (translation_id, kind) do update set
    attempts = case when public.ai_attempts.value is distinct from excluded.value or public.ai_attempts.updated_at < now() - interval '24 hours'
                    then 1 else public.ai_attempts.attempts + 1 end,
    value = excluded.value, last_error = excluded.last_error, updated_at = now();
end $$;

-- A backoff of about an hour after a failed digest, instead of retrying every minute.
create or replace function public.ai_digest_defer(_org uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  insert into public.ai_digests(org_id, sent_at) values (_org, now() - interval '5 days 23 hours');
end $$;

create or replace function public.ai_autopilot_work(_per_project int default 20, _projects int default 5)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _out jsonb := '[]'::jsonb; _p record; _tr jsonb; _rv jsonb;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  for _p in
    select s.*, pr.source_locale from public.project_ai_settings s join public.projects pr on pr.id = s.project_id
    join public.organizations o on o.id = s.org_id
    where (s.auto_translate or s.auto_review) and pr.archived_at is null and o.suspended_at is null
    order by s.updated_at limit _projects
  loop
    _tr := '[]'; _rv := '[]';
    if _p.auto_translate then
      select coalesce(jsonb_agg(jsonb_build_object('keyId', x.key_id, 'locale', x.locale, 'id', x.id)), '[]') into _tr from (
        select t.id, t.key_id, t.locale from public.translations t join public.keys k on k.id = t.key_id
        where t.project_id = _p.project_id and t.status = 'untranslated' and k.source_text <> ''
          and not exists (select 1 from public.ai_attempts a where a.translation_id = t.id and a.kind = 'translate'
                          and a.attempts >= 3 and a.updated_at > now() - interval '24 hours')
        order by t.created_at limit _per_project) x;
    end if;
    if _p.auto_review then
      select coalesce(jsonb_agg(x.id), '[]') into _rv from (
        select t.id from public.translations t
        where t.project_id = _p.project_id and t.status in ('ai', 'review') and t.value <> ''
          and not exists (select 1 from public.translation_reviews r where r.translation_id = t.id and r.value = t.value)
          and not exists (select 1 from public.ai_attempts a where a.translation_id = t.id and a.kind = 'review' and a.value = t.value
                          and a.attempts >= 3 and a.updated_at > now() - interval '24 hours')
        order by t.updated_at limit _per_project) x;
    end if;
    if jsonb_array_length(_tr) > 0 or jsonb_array_length(_rv) > 0 then
      _out := _out || jsonb_build_object('project_id', _p.project_id, 'org_id', _p.org_id, 'auto_approve_min', _p.auto_approve_min,
        'translate', _tr, 'review', _rv);
    end if;
  end loop;
  return _out;
end $$;

revoke execute on function public.ai_note_failure(uuid, text, text, text), public.ai_digest_defer(uuid) from public, anon, authenticated;
grant execute on function public.ai_note_failure(uuid, text, text, text), public.ai_digest_defer(uuid) to service_role;
