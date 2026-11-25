-- Environments become records each organization manages (add, rename, reorder, remove) instead of a fixed type.
-- Every organization starts with Dev, Staging and Production. `position` is the release pipeline (lowest first):
-- promotion moves one step up it. Exactly one environment is the default: what is used when none is named, and what
-- project progress counts. See docs/adr/0003-custom-environments.md.

drop function public.ai_project_stats(uuid);
drop function public.bulk_replace_translations(uuid,environment,text,text,text,boolean,boolean,boolean,boolean);
drop function public.create_distribution(uuid,environment,text,boolean);
drop function public.create_task(uuid,environment,text,text,text,text,date,uuid[],uuid[]);
drop function public.dashboard_completion(uuid,uuid,environment);
drop function public.dashboard_kpis(uuid,uuid,environment);
drop function public.dashboard_throughput(uuid,uuid,environment,integer);
drop function public.diff_environments(uuid,environment,environment);
drop function public.distribution_by_token(text);
drop function public.import_bundle(uuid,environment,jsonb,boolean);
drop function public.import_entries(uuid,environment,text,jsonb,text);
drop function public.key_tags(uuid,environment);
drop function public.list_keys(uuid,environment,translation_status,text,text,text,text,uuid,integer);
drop function public.merge_environments(uuid,environment,environment,text[]);
drop function public.merge_path_ok(environment,environment);
drop function public.pre_translate_from_tm(uuid,environment,text[],integer,integer);
drop function public.project_stats(uuid);
drop function public.promote_environment(uuid,environment,environment);
drop function public.report_cost_estimate(uuid,uuid,environment,numeric,numeric);
drop function public.report_summary(uuid,uuid,environment,date,date);
drop function public.status_counts(uuid,environment,text[]);

create table public.environments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  key text not null check (key ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  position int not null,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  unique (org_id, key)
);
create unique index environments_one_default on public.environments(org_id) where is_default;
revoke all on public.environments from anon, authenticated;
grant select on public.environments to authenticated;
grant all on public.environments to service_role;
alter table public.environments enable row level security;
create policy "members read environments" on public.environments for select to authenticated
  using (public.is_org_member(org_id, auth.uid()));

create or replace function public.seed_environments()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.environments(org_id, key, name, position, is_default) values
    (new.id, 'dev', 'Dev', 1, false), (new.id, 'staging', 'Staging', 2, false), (new.id, 'production', 'Production', 3, true);
  return new;
end $$;
revoke execute on function public.seed_environments() from public, anon, authenticated;
create trigger seed_environments after insert on public.organizations
  for each row execute function public.seed_environments();

insert into public.environments(org_id, key, name, position, is_default)
select o.id, d.key, d.name, d.position, d.key = 'production'
from public.organizations o
cross join (values ('dev', 'Dev', 1), ('staging', 'Staging', 2), ('production', 'Production', 3)) d(key, name, position);

alter table public.keys alter column environment drop default, alter column environment type text using environment::text;
alter table public.tasks alter column environment drop default, alter column environment type text using environment::text;
alter table public.distributions alter column environment drop default, alter column environment type text using environment::text;
-- Renaming an environment's key carries its content along; one that still has content cannot be removed.
alter table public.keys add constraint keys_environment_fk foreign key (org_id, environment)
  references public.environments(org_id, key) on update cascade;
alter table public.tasks add constraint tasks_environment_fk foreign key (org_id, environment)
  references public.environments(org_id, key) on update cascade;
alter table public.distributions add constraint distributions_environment_fk foreign key (org_id, environment)
  references public.environments(org_id, key) on update cascade;

-- The organization's default environment. Runs with the caller's rights, so it answers only for their organizations.
create or replace function public.default_environment(_org uuid)
returns text language sql stable set search_path = public as $$
  select key from public.environments where org_id = _org and is_default
$$;
revoke execute on function public.default_environment(uuid) from public, anon;
grant execute on function public.default_environment(uuid) to authenticated, service_role;

-- Rows written without naming an environment go to the default one.
create or replace function public.fill_environment()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.environment is null then
    select key into new.environment from public.environments where org_id = new.org_id and is_default;
  end if;
  return new;
end $$;
revoke execute on function public.fill_environment() from public, anon, authenticated;
create trigger fill_environment before insert on public.keys for each row execute function public.fill_environment();
create trigger fill_environment before insert on public.tasks for each row execute function public.fill_environment();
create trigger fill_environment before insert on public.distributions for each row execute function public.fill_environment();

CREATE OR REPLACE FUNCTION public.ai_project_stats(_project uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'strings', (select count(*) from public.keys k where k.project_id = _project and k.environment = public.default_environment(public.project_org(_project))),
    'by_language', coalesce((
      select jsonb_object_agg(locale, counts) from (
        select t.locale, jsonb_object_agg(t.status, t.n) as counts from (
          select t.locale, t.status::text as status, count(*) as n
          from public.translations t join public.keys k on k.id = t.key_id
          where t.project_id = _project and k.environment = public.default_environment(public.project_org(_project)) group by t.locale, t.status) t
        group by t.locale) l), '{}'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.bulk_replace_translations(_project uuid, _env text, _locale text, _find text, _replace text, _match_case boolean DEFAULT false, _whole_word boolean DEFAULT false, _dry_run boolean DEFAULT true, _include_approved boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _org uuid := public.project_org(_project); _pat text; _rep text; _flags text := case when _match_case then 'g' else 'gi' end;
  _r record; _new text; _matched int := 0; _changed int := 0; _approved int := 0; _ph int := 0; _samples jsonb := '[]'::jsonb;
begin
  if _org is null then raise exception 'Project not found' using errcode = 'P0002'; end if;
  if not public.is_service_call() then
    perform public.require_permission(_org, 'translations.edit');
    if not public.can_edit_locale(_org, auth.uid(), _project, _locale) then raise exception 'You are not assigned to this language' using errcode = '42501'; end if;
  end if;
  perform public.assert_project_active(_project);
  if coalesce(_find, '') = '' or char_length(_find) > 200 then raise exception 'Enter the text to find (up to 200 characters)' using errcode = '22023'; end if;
  if char_length(coalesce(_replace, '')) > 2000 then raise exception 'The replacement is too long' using errcode = '22023'; end if;
  if not exists (select 1 from public.project_locales where project_id = _project and locale = _locale and not is_source) then
    raise exception 'Locale % is not a target of this project', _locale using errcode = '22023';
  end if;
  _pat := regexp_replace(_find, '([.*+?^${}()|\[\]\\])', '\\\1', 'g');
  if _whole_word then _pat := '\y' || _pat || '\y'; end if;
  _rep := replace(coalesce(_replace, ''), '\', '\\');
  for _r in
    select t.id, t.value, t.status, k.name from public.translations t join public.keys k on k.id = t.key_id
    where t.project_id = _project and t.locale = _locale and k.environment = _env and t.value <> ''
      and (case when _match_case then t.value ~ _pat else t.value ~* _pat end)
    order by k.name limit 5000
  loop
    _matched := _matched + 1;
    if _r.status = 'approved' and not _include_approved then _approved := _approved + 1; continue; end if;
    _new := regexp_replace(_r.value, _pat, _rep, _flags);
    if _new = _r.value then continue; end if;
    if public.placeholder_signature(_new) <> public.placeholder_signature(_r.value) then _ph := _ph + 1; continue; end if;
    if jsonb_array_length(_samples) < 5 then _samples := _samples || jsonb_build_array(jsonb_build_object('key', _r.name, 'before', _r.value, 'after', _new)); end if;
    if not _dry_run then
      perform set_config('lokalize.system_change', 'on', true);
      perform set_config('lokalize.change_source', 'replace', true);
      update public.translations set value = _new, status = case when _r.status = 'approved' then 'review'::public.translation_status else 'draft'::public.translation_status end,
        author_id = auth.uid(), reviewer_id = null, outdated = false, low_confidence = false, self_approved = false, reject_reason = null where id = _r.id;
      perform set_config('lokalize.system_change', 'off', true);
      perform set_config('lokalize.change_source', 'edit', true);
    end if;
    _changed := _changed + 1;
  end loop;
  if not _dry_run and _changed > 0 then
    perform public.write_audit(_org, 'translations.bulk_replaced', 'project', _project::text,
      jsonb_build_object('locale', _locale, 'find', _find, 'changed', _changed, 'include_approved', _include_approved));
  end if;
  return jsonb_build_object('dry_run', _dry_run, 'matched', _matched, 'changed', _changed, 'skipped_approved', _approved,
    'skipped_placeholders', _ph, 'samples', _samples);
end $function$;

CREATE OR REPLACE FUNCTION public.create_distribution(_project uuid, _env text, _name text, _include_unapproved boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare _org uuid := public.project_org(_project); _prefix text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8); _token text; _id uuid; _n text := btrim(coalesce(_name, ''));
begin
  if _org is null then raise exception 'Project not found' using errcode = 'P0002'; end if;
  perform public.require_permission(_org, 'projects.configure');
  perform public.assert_project_active(_project);
  if _n = '' then raise exception 'Give the distribution a name' using errcode = '22023'; end if;
  if (select count(*) from public.distributions where project_id = _project and revoked_at is null) >= 10 then
    raise exception 'A project can have at most 10 active distributions' using errcode = '22023';
  end if;
  _token := 'bd_' || _prefix || '_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.distributions(org_id, project_id, environment, name, prefix, token_hash, include_unapproved)
  values (_org, _project, _env, _n, _prefix, public.hash_token(_token), coalesce(_include_unapproved, false)) returning id into _id;
  perform public.write_audit(_org, 'distribution.created', 'distribution', _id::text, jsonb_build_object('name', _n, 'environment', _env, 'include_unapproved', coalesce(_include_unapproved, false)));
  return jsonb_build_object('id', _id, 'token', _token, 'prefix', _prefix);
end $function$;

CREATE OR REPLACE FUNCTION public.create_task(_project uuid, _env text, _kind text, _locale text, _title text, _description text, _due date, _assignees uuid[], _key_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare _org uuid := public.project_org(_project); _id uuid; _n int; _a uuid; _t text := btrim(coalesce(_title, ''));
begin
  if _org is null then raise exception 'Project not found' using errcode = 'P0002'; end if;
  perform public.require_permission(_org, 'tasks.manage');
  perform public.assert_project_active(_project);
  if _kind not in ('translate', 'review') then raise exception 'Task type must be translate or review' using errcode = '22023'; end if;
  if _t = '' then raise exception 'Give the task a title' using errcode = '22023'; end if;
  if _due is not null and _due < current_date then raise exception 'The due date cannot be in the past' using errcode = '22023'; end if;
  if not exists (select 1 from public.project_locales where project_id = _project and locale = _locale and not is_source) then
    raise exception 'Locale % is not a target of this project', _locale using errcode = '22023';
  end if;
  foreach _a in array coalesce(_assignees, '{}') loop
    if not public.is_org_member(_org, _a) then raise exception 'Assignees must be members of the organization' using errcode = '22023'; end if;
  end loop;
  insert into public.tasks(org_id, project_id, environment, kind, locale, title, description, due_date, created_by)
  values (_org, _project, _env, _kind, _locale, _t, coalesce(_description, ''), _due, auth.uid()) returning id into _id;
  insert into public.task_items(task_id, translation_id, org_id)
  select _id, t.id, _org from public.translations t join public.keys k on k.id = t.key_id
  where t.project_id = _project and t.locale = _locale and k.environment = _env
    and ((_kind = 'translate' and t.status in ('untranslated', 'rejected')) or (_kind = 'review' and t.status = 'review'))
    and (_key_ids is null or k.id = any(_key_ids));
  get diagnostics _n = row_count;
  if _n = 0 then raise exception 'No strings match this task: there is nothing to %', case _kind when 'translate' then 'translate' else 'review' end using errcode = '22023'; end if;
  insert into public.task_assignees(task_id, user_id, org_id) select _id, a, _org from unnest(coalesce(_assignees, '{}')) a on conflict do nothing;
  foreach _a in array coalesce(_assignees, '{}') loop
    perform public.notify(_org, _a, 'task_assigned', 'New task: ' || _t, _n || ' strings in ' || _locale || coalesce(' due ' || _due::text, ''), '/tasks/' || _id, jsonb_build_object('task_id', _id));
  end loop;
  perform public.write_audit(_org, 'task.created', 'task', _id::text, jsonb_build_object('title', _t, 'kind', _kind, 'locale', _locale, 'items', _n));
  return _id;
end $function$;

CREATE OR REPLACE FUNCTION public.dashboard_completion(_org uuid, _project uuid DEFAULT NULL::uuid, _env text DEFAULT NULL::text)
 RETURNS TABLE(locale text, approved bigint, total bigint, pct integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select tr.locale, count(*) filter (where tr.status = 'approved'), count(*),
         coalesce(round(100.0 * count(*) filter (where tr.status = 'approved') / nullif(count(*), 0)), 0)::int
  from public.translations tr join public.keys k on k.id = tr.key_id
  where tr.org_id = _org and k.environment = coalesce(_env, public.default_environment(_org)) and (_project is null or tr.project_id = _project)
  group by tr.locale order by tr.locale
$function$;

CREATE OR REPLACE FUNCTION public.dashboard_kpis(_org uuid, _project uuid DEFAULT NULL::uuid, _env text DEFAULT NULL::text)
 RETURNS TABLE(total_keys bigint, total_words bigint, completion_pct integer, pending_reviews bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with k as (select id, source_text from public.keys where org_id = _org and environment = coalesce(_env, public.default_environment(_org)) and (_project is null or project_id = _project)),
       t as (select tr.status from public.translations tr join k on k.id = tr.key_id)
  select (select count(*) from k),
         (select coalesce(sum(public.word_count(source_text)), 0)::bigint from k),
         coalesce(round(100.0 * (select count(*) from t where status = 'approved') / nullif((select count(*) from t), 0)), 0)::int,
         (select count(*) from t where status = 'review')
$function$;

CREATE OR REPLACE FUNCTION public.dashboard_throughput(_org uuid, _project uuid DEFAULT NULL::uuid, _env text DEFAULT NULL::text, _weeks integer DEFAULT 8)
 RETURNS TABLE(week_start date, ai_words bigint, human_words bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select w::date,
         coalesce(a.ai, 0)::bigint,
         coalesce(a.human, 0)::bigint
  from generate_series(date_trunc('week', now())::date - (greatest(_weeks, 1) - 1) * 7, date_trunc('week', now())::date, interval '7 days') w
  left join (
    select date_trunc('week', h.created_at)::date as wk,
           sum(case when h.new_status = 'ai' then public.word_count(k.source_text) end) as ai,
           sum(case when h.new_status = 'approved' then public.word_count(k.source_text) end) as human
    from public.translation_history h join public.keys k on k.id = h.key_id
    where h.org_id = _org and k.environment = coalesce(_env, public.default_environment(_org)) and (_project is null or k.project_id = _project)
    group by 1
  ) a on a.wk = w::date
  order by w
$function$;

CREATE OR REPLACE FUNCTION public.diff_environments(_project uuid, _from text, _to text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare _org uuid := public.project_org(_project); _only_target int; _result jsonb;
begin
  if _org is null or not public.is_org_member(_org, auth.uid()) then raise exception 'Project not found'; end if;
  if not public.merge_path_ok(_org, _from, _to) then raise exception 'Unsupported comparison % -> %', _from, _to; end if;
  select count(*) into _only_target from public.keys pk
    where pk.project_id = _project and pk.environment = _to
      and not exists (select 1 from public.keys sk where sk.project_id = _project and sk.environment = _from and sk.name = pk.name);
  with diff as (
    select sk.name,
      case
        when pk.id is null then 'added'
        when (pk.source_text, pk.max_length, pk.plural, pk.context, pk.tags) is distinct from (sk.source_text, sk.max_length, sk.plural, sk.context, sk.tags) then 'source_changed'
        else 'translations_changed'
      end as change,
      coalesce(d.differing, 0) as differing, coalesce(d.overwrites, 0) as overwrites
    from public.keys sk
    left join public.keys pk on pk.project_id = _project and pk.environment = _to and pk.name = sk.name
    left join lateral (
      select count(*) filter (where pt.id is null or pt.value is distinct from st.value or pt.status <> 'approved') as differing,
             count(*) filter (where pt.status = 'approved' and pt.value is distinct from st.value) as overwrites
      from public.translations st
      left join public.translations pt on pt.key_id = pk.id and pt.locale = st.locale
      where st.key_id = sk.id and st.status = 'approved'
    ) d on true
    where sk.project_id = _project and sk.environment = _from
      and (pk.id is null
        or (pk.source_text, pk.max_length, pk.plural, pk.context, pk.tags) is distinct from (sk.source_text, sk.max_length, sk.plural, sk.context, sk.tags)
        or coalesce(d.differing, 0) > 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from diff),
    'only_in_target', _only_target,
    'items', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'change', change, 'translations', differing, 'overwrites', overwrites) order by name)
                       from (select * from diff order by name limit 500) x), '[]'::jsonb))
  into _result;
  return _result;
end $function$;

CREATE OR REPLACE FUNCTION public.distribution_by_token(_token text)
 RETURNS TABLE(id uuid, org_id uuid, project_id uuid, environment text, include_unapproved boolean, project_name text, source_locale text, locales text[], version text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare _d public.distributions;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into _d from public.distributions where token_hash = public.hash_token(_token) and revoked_at is null;
  if not found then return; end if;
  if _d.last_used_at is null or _d.last_used_at < now() - interval '1 minute' then
    update public.distributions set last_used_at = now() where distributions.id = _d.id;
  end if;
  return query select _d.id, _d.org_id, _d.project_id, _d.environment, _d.include_unapproved, p.name, p.source_locale,
    (select coalesce(array_agg(l.locale order by l.locale), '{}') from public.project_locales l where l.project_id = _d.project_id and not l.is_source),
    -- Changes whenever anything this distribution can serve changes (any key edit, translation edit or status change).
    left(md5(coalesce((select max(k.updated_at)::text from public.keys k where k.project_id = _d.project_id), '') || '|'
      || coalesce((select max(t.updated_at)::text from public.translations t where t.project_id = _d.project_id and (_d.include_unapproved or t.status = 'approved')), '') || '|'
      || (select count(*) from public.keys k where k.project_id = _d.project_id and k.environment = _d.environment)::text || '|'
      || (select count(*) from public.translations t where t.project_id = _d.project_id and (_d.include_unapproved or t.status = 'approved'))::text || '|'
      || _d.include_unapproved::text), 16)
    from public.projects p where p.id = _d.project_id and p.archived_at is null and not exists (select 1 from public.organizations o where o.id = p.org_id and o.suspended_at is not null);
end $function$;

CREATE OR REPLACE FUNCTION public.import_bundle(_project uuid, _env text, _bundle jsonb, _approve boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _org uuid := public.project_org(_project); _src text; _b jsonb; _k public.keys; _t public.translations;
  _name text; _srcval text; _loc text; _tr jsonb; _val text; _ctx text; _tags text[];
  _keys_created int := 0; _keys_existing int := 0; _created int := 0; _approved int := 0; _skipped int := 0;
  _invalid jsonb := '[]'::jsonb; _unknown text[] := '{}';
begin
  if _org is null then raise exception 'Project not found'; end if;
  if not public.is_service_call() then
    perform public.require_permission(_org, 'files.import');
    if _approve then perform public.require_permission(_org, 'translations.approve'); end if;
  end if;
  perform public.assert_project_active(_project);
  if jsonb_typeof(_bundle) <> 'array' then raise exception 'Bundle must be an array'; end if;
  if jsonb_array_length(_bundle) > 20000 then raise exception 'At most 20000 keys per import'; end if;
  select source_locale into _src from public.projects where id = _project;
  for _b in select value from jsonb_array_elements(_bundle) loop
    _name := _b->>'key';
    if _name is null or _name !~ '^[A-Za-z0-9_.:/@-]+$' or char_length(_name) > 255 then
      _invalid := _invalid || jsonb_build_array(jsonb_build_object('key', coalesce(_name, ''), 'reason', 'Invalid key name')); continue;
    end if;
    _srcval := coalesce(_b->'translations'->_src->>'value', '');
    select * into _k from public.keys where project_id = _project and environment = _env and name = _name;
    if not found then
      if _srcval = '' then
        _invalid := _invalid || jsonb_build_array(jsonb_build_object('key', _name, 'reason', 'No text in the source language')); continue;
      end if;
      _ctx := left(coalesce(_b->>'context', ''), 2000);
      select coalesce(array_agg(left(t, 60)), '{}') into _tags from (
        select distinct btrim(x) as t from jsonb_array_elements_text(coalesce(_b->'tags', '[]'::jsonb)) x where btrim(x) <> '' limit 20) q;
      insert into public.keys(org_id, project_id, environment, name, source_text, context, tags)
      values (_org, _project, _env, _name, _srcval, _ctx, _tags) returning * into _k;
      _keys_created := _keys_created + 1;
    else
      _keys_existing := _keys_existing + 1;
    end if;
    for _loc, _tr in select key, value from jsonb_each(coalesce(_b->'translations', '{}'::jsonb)) loop
      if _loc = _src then continue; end if;
      if not exists (select 1 from public.project_locales where project_id = _project and locale = _loc) then
        if not (_loc = any(_unknown)) then _unknown := _unknown || _loc; end if;
        continue;
      end if;
      _val := coalesce(_tr->>'value', '');
      select * into _t from public.translations where key_id = _k.id and locale = _loc;
      if not found or _val = '' or _t.value <> '' then _skipped := _skipped + 1; continue; end if;
      perform set_config('lokalize.system_change', 'on', true);
      perform set_config('lokalize.change_source', 'import', true);
      update public.translations set value = _val,
        status = case when _approve and coalesce((_tr->>'reviewed')::boolean, false) then 'approved'::public.translation_status else 'draft'::public.translation_status end,
        author_id = auth.uid(), reviewer_id = null, outdated = false, low_confidence = false, self_approved = false, reject_reason = null
      where id = _t.id;
      perform set_config('lokalize.system_change', 'off', true);
      perform set_config('lokalize.change_source', 'edit', true);
      _created := _created + 1;
      if _approve and coalesce((_tr->>'reviewed')::boolean, false) then _approved := _approved + 1; end if;
    end loop;
  end loop;
  return jsonb_build_object('keys_created', _keys_created, 'keys_existing', _keys_existing, 'translations', _created,
    'approved', _approved, 'skipped', _skipped, 'unknown_languages', to_jsonb(_unknown), 'invalid', _invalid);
end $function$;

CREATE OR REPLACE FUNCTION public.import_entries(_project uuid, _env text, _locale text, _entries jsonb, _strategy text DEFAULT 'keep'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _org uuid := public.project_org(_project); _src text; _e jsonb; _name text; _val text; _k public.keys; _t public.translations;
  _created int := 0; _updated int := 0; _skipped int := 0; _invalid jsonb := '[]'::jsonb;
begin
  if _org is null then raise exception 'Project not found'; end if;
  -- API keys call this as the service role after the REST layer has scoped them to their organization.
  if not public.is_service_call() then perform public.require_permission(_org, 'files.import'); end if;
  perform public.assert_project_active(_project);
  if _strategy not in ('keep', 'overwrite') then raise exception 'Unknown conflict strategy %', _strategy; end if;
  if jsonb_typeof(_entries) <> 'array' then raise exception 'Entries must be an array'; end if;
  select source_locale into _src from public.projects where id = _project;
  if _locale <> _src and not exists (select 1 from public.project_locales where project_id = _project and locale = _locale) then
    raise exception 'Locale % is not a target of this project', _locale;
  end if;
  for _e in select value from jsonb_array_elements(_entries) loop
    _name := _e->>'key'; _val := coalesce(_e->>'value', '');
    if _locale = _src then
      if _name !~ '^[A-Za-z0-9_.:/@-]+$' or char_length(_name) > 255 then
        _invalid := _invalid || jsonb_build_array(jsonb_build_object('key', _name, 'reason', 'Invalid key name')); continue;
      end if;
      select * into _k from public.keys where project_id = _project and environment = _env and name = _name;
      if not found then
        insert into public.keys(org_id, project_id, environment, name, source_text) values (_org, _project, _env, _name, _val);
        _created := _created + 1;
      elsif _k.source_text = _val then _skipped := _skipped + 1;
      elsif _strategy = 'overwrite' then
        update public.keys set source_text = _val where id = _k.id; _updated := _updated + 1;
      else _skipped := _skipped + 1;
      end if;
    else
      select * into _k from public.keys where project_id = _project and environment = _env and name = _name;
      if not found then
        _invalid := _invalid || jsonb_build_array(jsonb_build_object('key', _name, 'reason', 'Unknown key')); continue;
      end if;
      select * into _t from public.translations where key_id = _k.id and locale = _locale;
      if _val = '' or _t.value = _val then _skipped := _skipped + 1; continue; end if;
      if _t.value <> '' and _strategy <> 'overwrite' then _skipped := _skipped + 1; continue; end if;
      perform set_config('lokalize.system_change', 'on', true);
      perform set_config('lokalize.change_source', 'import', true);
      update public.translations set value = _val, status = 'draft', author_id = auth.uid(), reviewer_id = null, outdated = false,
        low_confidence = false, self_approved = false, reject_reason = null where id = _t.id;
      perform set_config('lokalize.system_change', 'off', true);
      perform set_config('lokalize.change_source', 'edit', true);
      if _t.value = '' then _created := _created + 1; else _updated := _updated + 1; end if;
    end if;
  end loop;
  return jsonb_build_object('created', _created, 'updated', _updated, 'skipped', _skipped, 'invalid', _invalid);
end $function$;

CREATE OR REPLACE FUNCTION public.key_tags(_project uuid, _env text)
 RETURNS TABLE(tag text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select distinct unnest(tags) as tag from public.keys where project_id = _project and environment = _env order by 1
$function$;

CREATE OR REPLACE FUNCTION public.list_keys(_project uuid, _env text, _status translation_status DEFAULT NULL::translation_status, _locale text DEFAULT NULL::text, _tag text DEFAULT NULL::text, _q text DEFAULT NULL::text, _after_name text DEFAULT NULL::text, _after_id uuid DEFAULT NULL::uuid, _limit integer DEFAULT 50)
 RETURNS TABLE(key_id uuid, name text, source_text text, max_length integer, plural boolean, tags text[], context text, updated_at timestamp with time zone, translations jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select k.id, k.name, k.source_text, k.max_length, k.plural, k.tags, k.context, k.updated_at,
    (select coalesce(jsonb_object_agg(t.locale, jsonb_build_object('id', t.id, 'status', t.status, 'value', t.value, 'version', t.version,
        'outdated', t.outdated, 'author_id', t.author_id, 'updated_at', t.updated_at)), '{}'::jsonb)
     from public.translations t where t.key_id = k.id)
  from public.keys k
  where k.project_id = _project and k.environment = _env
    and (_tag is null or k.tags @> array[_tag])
    and (_q is null or k.name ilike '%' || _q || '%' or k.source_text ilike '%' || _q || '%')
    and (_status is null or exists (select 1 from public.translations t where t.key_id = k.id and t.status = _status and (_locale is null or t.locale = _locale)))
    and (_after_name is null or (k.name, k.id) > (_after_name, _after_id))
  order by k.name, k.id
  limit least(greatest(_limit, 1), 200)
$function$;

CREATE OR REPLACE FUNCTION public.merge_environments(_project uuid, _from text, _to text, _names text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare _org uuid := public.project_org(_project); _sk public.keys; _pk public.keys; _tr public.translations;
  _created int := 0; _updated int := 0; _n int; _changed boolean; _isnew boolean; _skipped int := 0;
begin
  if _org is null then raise exception 'Project not found'; end if;
  perform public.require_permission(_org, 'projects.configure');
  perform public.assert_project_active(_project);
  if not public.merge_path_ok(_org, _from, _to) then raise exception 'Unsupported merge % -> %', _from, _to; end if;
  if _names is not null and cardinality(_names) > 1000 then raise exception 'Merge at most 1000 strings at a time'; end if;
  for _sk in select * from public.keys where project_id = _project and environment = _from
    and (_names is null or name = any(_names)) order by name loop
    _changed := false; _isnew := false;
    select * into _pk from public.keys where project_id = _project and environment = _to and name = _sk.name;
    if not found then
      insert into public.keys(org_id, project_id, environment, name, source_text, max_length, plural, context, tags)
      values (_org, _project, _to, _sk.name, _sk.source_text, _sk.max_length, _sk.plural, _sk.context, _sk.tags) returning * into _pk;
      _created := _created + 1; _isnew := true;
    elsif (_pk.source_text, _pk.max_length, _pk.plural, _pk.context, _pk.tags) is distinct from (_sk.source_text, _sk.max_length, _sk.plural, _sk.context, _sk.tags) then
      update public.keys set source_text = _sk.source_text, max_length = _sk.max_length, plural = _sk.plural, context = _sk.context, tags = _sk.tags where id = _pk.id;
      _updated := _updated + 1; _changed := true;
    end if;
    perform set_config('lokalize.system_change', 'on', true);
    perform set_config('lokalize.change_source', 'promote', true);
    for _tr in select * from public.translations where key_id = _sk.id and status = 'approved' loop
      update public.translations set value = _tr.value, status = 'approved', author_id = _tr.author_id, reviewer_id = _tr.reviewer_id, outdated = false
      where key_id = _pk.id and locale = _tr.locale and (value is distinct from _tr.value or status <> 'approved');
      get diagnostics _n = row_count;
      if _n > 0 and not _changed and not _isnew then _updated := _updated + 1; _changed := true; end if;
    end loop;
    perform set_config('lokalize.system_change', 'off', true);
    perform set_config('lokalize.change_source', 'edit', true);
  end loop;
  if _names is not null then
    _skipped := cardinality(_names) - (select count(*) from public.keys where project_id = _project and environment = _from and name = any(_names));
  end if;
  return jsonb_build_object('created', _created, 'updated', _updated, 'not_found', greatest(_skipped, 0));
end $function$;

CREATE OR REPLACE FUNCTION public.pre_translate_from_tm(_project uuid, _env text DEFAULT NULL::text, _locales text[] DEFAULT NULL::text[], _threshold integer DEFAULT 100, _limit integer DEFAULT 5000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  _org uuid := public.project_org(_project); _src text; _loc text; _r record; _m record;
  _by jsonb := '{}'::jsonb; _filled int := 0; _nomatch int := 0; _ph int := 0; _n int; _left int := least(greatest(_limit, 1), 20000);
begin
  if _org is null then raise exception 'Project not found' using errcode = 'P0002'; end if;
  if _threshold < 50 or _threshold > 100 then raise exception 'Threshold must be between 50 and 100' using errcode = '22023'; end if;
  if not public.is_service_call() then perform public.require_permission(_org, 'translations.edit'); end if;
  perform public.assert_project_active(_project);
  select source_locale into _src from public.projects where id = _project;
  for _loc in
    select l.locale from public.project_locales l
    where l.project_id = _project and not l.is_source and (_locales is null or l.locale = any(_locales)) order by l.locale
  loop
    if not public.is_service_call() and not public.can_edit_locale(_org, auth.uid(), _project, _loc) then continue; end if;
    _n := 0;
    for _r in
      select t.id as tid, k.id as kid, k.source_text from public.translations t join public.keys k on k.id = t.key_id
      where t.project_id = _project and t.locale = _loc and t.status = 'untranslated' and k.environment = coalesce(_env, public.default_environment(public.project_org(_project))) and k.source_text <> ''
      order by k.name limit _left
    loop
      select tm.target_text,
             case when tm.source_text = _r.source_text then 100
                  else round(100 * 2 * similarity(tm.source_text, _r.source_text) / (1 + similarity(tm.source_text, _r.source_text)))::int end as score
        into _m
        from public.translation_memory tm
       where tm.org_id = _org and tm.source_locale = _src and tm.target_locale = _loc
         and (tm.key_id is distinct from _r.kid) and tm.source_text % _r.source_text and tm.target_text <> ''
       order by score desc, tm.updated_at desc limit 1;
      if not found or _m.score < _threshold then _nomatch := _nomatch + 1; continue; end if;
      if public.placeholder_signature(_m.target_text) <> public.placeholder_signature(_r.source_text) then _ph := _ph + 1; continue; end if;
      perform set_config('lokalize.system_change', 'on', true);
      perform set_config('lokalize.change_source', 'tm', true);
      update public.translations set value = _m.target_text, status = 'draft', author_id = auth.uid(), reviewer_id = null, outdated = false,
        low_confidence = _m.score < 100, self_approved = false, reject_reason = null where id = _r.tid;
      perform set_config('lokalize.system_change', 'off', true);
      perform set_config('lokalize.change_source', 'edit', true);
      _n := _n + 1;
    end loop;
    _filled := _filled + _n;
    _left := _left - _n;
    _by := _by || jsonb_build_object(_loc, _n);
    exit when _left <= 0;
  end loop;
  return jsonb_build_object('filled', _filled, 'by_locale', _by, 'no_match', _nomatch, 'placeholder_mismatch', _ph);
end $function$;

CREATE OR REPLACE FUNCTION public.project_stats(_org uuid)
 RETURNS TABLE(project_id uuid, org_id uuid, key_count bigint, locale_count bigint, progress integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select p.id, p.org_id, k.cnt, l.cnt,
    coalesce(round(100.0 * a.cnt / nullif(k.cnt * l.cnt, 0)), 0)::int
  from public.projects p
  cross join lateral (select count(*) as cnt from public.keys k where k.project_id = p.id and k.environment = public.default_environment(_org)) k
  cross join lateral (select count(*) as cnt from public.project_locales l where l.project_id = p.id and not l.is_source) l
  cross join lateral (
    select count(*) as cnt from public.translations t join public.keys kk on kk.id = t.key_id
    where t.project_id = p.id and kk.environment = public.default_environment(_org) and t.status = 'approved') a
  where p.org_id = _org
$function$;

CREATE OR REPLACE FUNCTION public.report_cost_estimate(_org uuid, _project uuid DEFAULT NULL::uuid, _env text DEFAULT NULL::text, _rate_translate numeric DEFAULT 0, _rate_review numeric DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare _rows jsonb;
begin
  if not public.is_service_call() then perform public.require_permission(_org, 'reports.read'); end if;
  if _rate_translate < 0 or _rate_review < 0 or _rate_translate > 1000 or _rate_review > 1000 then
    raise exception 'Rates must be between 0 and 1000' using errcode = '22023';
  end if;
  with base as (
    select tr.locale, tr.status, k.source_text, public.word_count(k.source_text) as w, k.project_id, p.source_locale,
      row_number() over (partition by tr.locale, k.source_text order by k.name, k.id) as rn,
      exists (select 1 from public.translation_memory tm where tm.org_id = _org and tm.source_locale = p.source_locale and tm.target_locale = tr.locale
              and tm.source_text = k.source_text and tm.target_text <> '') as tm_hit
    from public.translations tr join public.keys k on k.id = tr.key_id join public.projects p on p.id = k.project_id
    where k.org_id = _org and k.environment = coalesce(_env, public.default_environment(_org)) and (_project is null or k.project_id = _project) and p.archived_at is null),
  per as (
    select locale,
      coalesce(sum(w) filter (where status in ('untranslated', 'rejected')), 0) as untranslated_words,
      coalesce(sum(w) filter (where status in ('untranslated', 'rejected') and tm_hit), 0) as tm_exact_words,
      coalesce(sum(w) filter (where status in ('untranslated', 'rejected') and not tm_hit and rn > 1), 0) as repetition_words,
      coalesce(sum(w) filter (where status in ('draft', 'ai', 'review')), 0) as review_words
    from base group by locale)
  select coalesce(jsonb_agg(jsonb_build_object(
      'locale', locale, 'untranslated_words', untranslated_words, 'tm_exact_words', tm_exact_words, 'repetition_words', repetition_words,
      'new_words', untranslated_words - tm_exact_words - repetition_words, 'review_words', review_words,
      'cost_translate', round((untranslated_words - tm_exact_words - repetition_words) * _rate_translate, 2),
      'cost_review', round(review_words * _rate_review, 2),
      'cost_total', round((untranslated_words - tm_exact_words - repetition_words) * _rate_translate + review_words * _rate_review, 2)) order by locale), '[]'::jsonb)
    into _rows from per;
  return jsonb_build_object('rates', jsonb_build_object('translate', _rate_translate, 'review', _rate_review), 'locales', _rows,
    'total', (select coalesce(sum((r->>'cost_total')::numeric), 0) from jsonb_array_elements(_rows) r));
end $function$;

CREATE OR REPLACE FUNCTION public.report_summary(_org uuid, _project uuid DEFAULT NULL::uuid, _env text DEFAULT NULL::text, _from date DEFAULT (((now() AT TIME ZONE 'utc'::text))::date - 29), _to date DEFAULT ((now() AT TIME ZONE 'utc'::text))::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare _result jsonb;
begin
  if not public.is_service_call() then perform public.require_permission(_org, 'reports.read'); end if;
  if _to < _from then raise exception 'The end date is before the start date' using errcode = '22023'; end if;
  if _to - _from > 366 then raise exception 'Choose a range of at most one year' using errcode = '22023'; end if;
  with k as (
    select k.id, k.project_id, public.word_count(k.source_text) as w from public.keys k
    where k.org_id = _org and k.environment = coalesce(_env, public.default_environment(_org)) and (_project is null or k.project_id = _project)),
  t as (
    select tr.locale, tr.status, k.w from public.translations tr join k on k.id = tr.key_id),
  hist as (
    select h.actor_id, h.new_status, h.prev_value, h.new_value, h.created_at from public.translation_history h
    join k on k.id = h.key_id where h.org_id = _org and h.created_at >= (_from::timestamp at time zone 'UTC') and h.created_at < ((_to + 1)::timestamp at time zone 'UTC'))
  select jsonb_build_object(
    'range', jsonb_build_object('from', _from, 'to', _to),
    'keys', (select count(*) from k),
    'source_words', (select coalesce(sum(w), 0) from k),
    'by_status', (select coalesce(jsonb_object_agg(status, words), '{}'::jsonb) from (select status, sum(w) as words from t group by status) s),
    'locales', (select coalesce(jsonb_agg(jsonb_build_object('locale', locale, 'words', words, 'approved_words', approved, 'translated_words', translated,
                  'pct', case when words = 0 then 0 else round(100.0 * approved / words) end) order by locale), '[]'::jsonb)
                from (select locale, sum(w) words, coalesce(sum(w) filter (where status = 'approved'), 0) approved,
                             coalesce(sum(w) filter (where status not in ('untranslated', 'rejected')), 0) translated from t group by locale) l),
    'contributors', (select coalesce(jsonb_agg(c order by (c->>'words')::int desc, c->>'email'), '[]'::jsonb) from (
        select jsonb_build_object('user_id', h.actor_id, 'email', u.email, 'display_name', p.display_name,
          'words', coalesce(sum(public.word_count(h.new_value)) filter (where h.new_status in ('draft', 'review') and h.new_value <> h.prev_value), 0),
          'edits', count(*) filter (where h.new_status in ('draft', 'review') and h.new_value <> h.prev_value),
          'approvals', count(*) filter (where h.new_status = 'approved'),
          'rejections', count(*) filter (where h.new_status = 'rejected')) c
        from hist h join auth.users u on u.id = h.actor_id left join public.profiles p on p.id = h.actor_id
        where h.actor_id is not null group by h.actor_id, u.email, p.display_name order by 1 limit 50) x),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', d::date,
                'edits', (select count(*) from hist h where h.created_at >= (d at time zone 'UTC') and h.created_at < (d at time zone 'UTC') + interval '1 day' and h.new_status in ('draft', 'review') and h.new_value <> h.prev_value),
                'approvals', (select count(*) from hist h where h.created_at >= (d at time zone 'UTC') and h.created_at < (d at time zone 'UTC') + interval '1 day' and h.new_status = 'approved')) order by d), '[]'::jsonb)
              from generate_series(_from::timestamp, _to::timestamp, interval '1 day') d)
  ) into _result;
  return _result;
end $function$;

CREATE OR REPLACE FUNCTION public.status_counts(_project uuid, _env text, _locales text[] DEFAULT NULL::text[])
 RETURNS TABLE(status translation_status, n bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select t.status, count(*) from public.translations t join public.keys k on k.id = t.key_id
  where k.project_id = _project and k.environment = _env and (_locales is null or t.locale = any(_locales))
  group by t.status
$function$;

CREATE OR REPLACE FUNCTION public.promote_environment(_project uuid, _from text, _to text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare _org uuid := public.project_org(_project); _sk public.keys; _pk public.keys; _tr public.translations;
  _created int := 0; _updated int := 0; _unchanged int := 0; _changed boolean; _isnew boolean; _n int;
begin
  if _org is null then raise exception 'Project not found'; end if;
  perform public.require_permission(_org, 'projects.configure');
  perform public.assert_project_active(_project);
  if not exists (
    select 1 from public.environments f join public.environments t on t.org_id = f.org_id
    where f.org_id = _org and f.key = _from and t.key = _to
      and t.position = (select min(n.position) from public.environments n where n.org_id = _org and n.position > f.position)
  ) then
    raise exception 'Unsupported promotion % -> %', _from, _to;
  end if;
  for _sk in select * from public.keys where project_id = _project and environment = _from order by name loop
    _changed := false;
    _isnew := false;
    select * into _pk from public.keys where project_id = _project and environment = _to and name = _sk.name;
    if not found then
      insert into public.keys(org_id, project_id, environment, name, source_text, max_length, plural, context, tags)
      values (_org, _project, _to, _sk.name, _sk.source_text, _sk.max_length, _sk.plural, _sk.context, _sk.tags) returning * into _pk;
      _created := _created + 1;
      _isnew := true;
    elsif (_pk.source_text, _pk.max_length, _pk.plural, _pk.context, _pk.tags) is distinct from (_sk.source_text, _sk.max_length, _sk.plural, _sk.context, _sk.tags) then
      update public.keys set source_text = _sk.source_text, max_length = _sk.max_length, plural = _sk.plural, context = _sk.context, tags = _sk.tags where id = _pk.id;
      _updated := _updated + 1;
      _changed := true;
    end if;
    perform set_config('lokalize.system_change', 'on', true);
    perform set_config('lokalize.change_source', 'promote', true);
    for _tr in select * from public.translations where key_id = _sk.id and status = 'approved' loop
      update public.translations set value = _tr.value, status = 'approved', author_id = _tr.author_id, reviewer_id = _tr.reviewer_id, outdated = false
      where key_id = _pk.id and locale = _tr.locale and (value is distinct from _tr.value or status <> 'approved');
      get diagnostics _n = row_count;
      if _n > 0 and not _changed and not _isnew then
        _updated := _updated + 1;
        _changed := true;
      end if;
    end loop;
    perform set_config('lokalize.system_change', 'off', true);
    perform set_config('lokalize.change_source', 'edit', true);
  end loop;
  _unchanged := (select count(*) from public.keys where project_id = _project and environment = _from) - _created - _updated;
  return jsonb_build_object('created', _created, 'updated', _updated, 'unchanged', _unchanged);
end $function$
;

-- Comparing and merging works between neighbours in the pipeline, in either direction.
create or replace function public.merge_path_ok(_org uuid, _from text, _to text)
returns boolean language sql stable set search_path = public as $$
  select exists (
    select 1 from public.environments f join public.environments t on t.org_id = f.org_id
    where f.org_id = _org and f.key = _from and t.key = _to and f.id <> t.id
      and not exists (select 1 from public.environments m where m.org_id = _org
        and m.position > least(f.position, t.position) and m.position < greatest(f.position, t.position)))
$$;
revoke execute on function public.merge_path_ok(uuid, text, text) from public, anon;
grant execute on function public.merge_path_ok(uuid, text, text) to authenticated, service_role;

-- Managing environments -------------------------------------------------------------------------
create or replace function public.create_environment(_org uuid, _key text, _name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid; _pos int; _k text := btrim(coalesce(_key, '')); _n text := btrim(coalesce(_name, ''));
begin
  perform public.require_permission(_org, 'projects.configure');
  perform 1 from public.environments where org_id = _org for update;
  if _k !~ '^[a-z0-9][a-z0-9_-]{0,31}$' then
    raise exception 'Use up to 32 lowercase letters, digits, hyphens or underscores for the identifier';
  end if;
  if char_length(_n) not between 1 and 40 then raise exception 'The name must be 1 to 40 characters'; end if;
  if (select count(*) from public.environments where org_id = _org) >= 20 then
    raise exception 'An organization can have at most 20 environments';
  end if;
  if exists (select 1 from public.environments where org_id = _org and key = _k) then
    raise exception 'An environment with this identifier already exists';
  end if;
  -- New environments join the pipeline just before the default one.
  select position into _pos from public.environments where org_id = _org and is_default;
  update public.environments set position = position + 1 where org_id = _org and position >= _pos;
  insert into public.environments(org_id, key, name, position) values (_org, _k, _n, _pos) returning id into _id;
  perform public.write_audit(_org, 'environment.created', 'environment', _id::text, jsonb_build_object('key', _k, 'name', _n));
  return _id;
end $$;

create or replace function public.update_environment(_id uuid, _name text, _key text)
returns void language plpgsql security definer set search_path = public as $$
declare _e public.environments; _k text := btrim(coalesce(_key, '')); _n text := btrim(coalesce(_name, ''));
begin
  select * into _e from public.environments where id = _id for update;
  if not found or not public.is_org_member(_e.org_id, auth.uid()) then raise exception 'Environment not found'; end if;
  perform public.require_permission(_e.org_id, 'projects.configure');
  if _k !~ '^[a-z0-9][a-z0-9_-]{0,31}$' then
    raise exception 'Use up to 32 lowercase letters, digits, hyphens or underscores for the identifier';
  end if;
  if char_length(_n) not between 1 and 40 then raise exception 'The name must be 1 to 40 characters'; end if;
  if exists (select 1 from public.environments where org_id = _e.org_id and key = _k and id <> _id) then
    raise exception 'An environment with this identifier already exists';
  end if;
  perform set_config('lokalize.system_change', 'on', true);
  update public.environments set name = _n, key = _k where id = _id;
  perform set_config('lokalize.system_change', 'off', true);
  perform public.write_audit(_e.org_id, 'environment.updated', 'environment', _id::text,
    jsonb_build_object('key', _k, 'name', _n, 'previous_key', _e.key, 'previous_name', _e.name));
end $$;

-- Moves one step along the pipeline: -1 earlier, 1 later.
create or replace function public.move_environment(_id uuid, _step int)
returns void language plpgsql security definer set search_path = public as $$
declare _e public.environments; _o public.environments;
begin
  select * into _e from public.environments where id = _id;
  if not found or not public.is_org_member(_e.org_id, auth.uid()) then raise exception 'Environment not found'; end if;
  perform public.require_permission(_e.org_id, 'projects.configure');
  perform 1 from public.environments where org_id = _e.org_id for update;
  select * into _e from public.environments where id = _id;
  if _step < 0 then
    select * into _o from public.environments where org_id = _e.org_id and position < _e.position order by position desc limit 1;
  else
    select * into _o from public.environments where org_id = _e.org_id and position > _e.position order by position limit 1;
  end if;
  if _o.id is null then return; end if;
  update public.environments set position = case id when _e.id then _o.position else _e.position end where id in (_e.id, _o.id);
  perform public.write_audit(_e.org_id, 'environment.moved', 'environment', _id::text, jsonb_build_object('key', _e.key));
end $$;

create or replace function public.set_default_environment(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _e public.environments;
begin
  select * into _e from public.environments where id = _id;
  if not found or not public.is_org_member(_e.org_id, auth.uid()) then raise exception 'Environment not found'; end if;
  perform public.require_permission(_e.org_id, 'projects.configure');
  perform 1 from public.environments where org_id = _e.org_id for update;
  update public.environments set is_default = false where org_id = _e.org_id and is_default;
  update public.environments set is_default = true where id = _id;
  perform public.write_audit(_e.org_id, 'environment.default_changed', 'environment', _id::text, jsonb_build_object('key', _e.key));
end $$;

-- What each environment holds, so the confirmation before removing one can say what goes with it.
create or replace function public.environment_usage(_org uuid)
returns table (key text, strings bigint, tasks bigint, distributions bigint)
language sql stable set search_path = public as $$
  select e.key,
    (select count(*) from public.keys k where k.org_id = e.org_id and k.environment = e.key),
    (select count(*) from public.tasks t where t.org_id = e.org_id and t.environment = e.key),
    (select count(*) from public.distributions d where d.org_id = e.org_id and d.environment = e.key and d.revoked_at is null)
  from public.environments e where e.org_id = _org
$$;

create or replace function public.delete_environment(_id uuid, _delete_content boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare _e public.environments; _keys int; _tasks int; _dists int;
begin
  select * into _e from public.environments where id = _id;
  if not found or not public.is_org_member(_e.org_id, auth.uid()) then raise exception 'Environment not found'; end if;
  perform public.require_permission(_e.org_id, 'projects.configure');
  perform 1 from public.environments where org_id = _e.org_id for update;
  select * into _e from public.environments where id = _id;
  if _e.is_default then raise exception 'Make another environment the default before removing this one'; end if;
  select count(*) into _keys from public.keys where org_id = _e.org_id and environment = _e.key;
  select count(*) into _tasks from public.tasks where org_id = _e.org_id and environment = _e.key;
  select count(*) into _dists from public.distributions where org_id = _e.org_id and environment = _e.key;
  if _keys + _tasks + _dists > 0 and not coalesce(_delete_content, false) then
    raise exception 'This environment still has content; confirm deleting it as well';
  end if;
  perform set_config('lokalize.system_change', 'on', true);
  delete from public.tasks where org_id = _e.org_id and environment = _e.key;
  delete from public.distributions where org_id = _e.org_id and environment = _e.key;
  delete from public.keys where org_id = _e.org_id and environment = _e.key;
  perform set_config('lokalize.system_change', 'off', true);
  delete from public.environments where id = _id;
  perform public.write_audit(_e.org_id, 'environment.deleted', 'environment', _id::text,
    jsonb_build_object('key', _e.key, 'name', _e.name, 'strings', _keys, 'tasks', _tasks, 'distributions', _dists));
end $$;

revoke execute on function public.create_environment(uuid, text, text), public.update_environment(uuid, text, text),
  public.move_environment(uuid, int), public.set_default_environment(uuid), public.environment_usage(uuid),
  public.delete_environment(uuid, boolean) from public, anon;
grant execute on function public.create_environment(uuid, text, text), public.update_environment(uuid, text, text),
  public.move_environment(uuid, int), public.set_default_environment(uuid), public.environment_usage(uuid),
  public.delete_environment(uuid, boolean) to authenticated;

revoke execute on function public.ai_project_stats(uuid) from public, anon;
grant execute on function public.ai_project_stats(uuid) to service_role;
revoke execute on function public.bulk_replace_translations(uuid,text,text,text,text,boolean,boolean,boolean,boolean) from public, anon;
grant execute on function public.bulk_replace_translations(uuid,text,text,text,text,boolean,boolean,boolean,boolean) to authenticated, service_role;
revoke execute on function public.create_distribution(uuid,text,text,boolean) from public, anon;
grant execute on function public.create_distribution(uuid,text,text,boolean) to authenticated;
revoke execute on function public.create_task(uuid,text,text,text,text,text,date,uuid[],uuid[]) from public, anon;
grant execute on function public.create_task(uuid,text,text,text,text,text,date,uuid[],uuid[]) to authenticated, service_role;
revoke execute on function public.dashboard_completion(uuid,uuid,text) from public, anon;
grant execute on function public.dashboard_completion(uuid,uuid,text) to authenticated, service_role;
revoke execute on function public.dashboard_kpis(uuid,uuid,text) from public, anon;
grant execute on function public.dashboard_kpis(uuid,uuid,text) to authenticated, service_role;
revoke execute on function public.dashboard_throughput(uuid,uuid,text,integer) from public, anon;
grant execute on function public.dashboard_throughput(uuid,uuid,text,integer) to authenticated, service_role;
revoke execute on function public.diff_environments(uuid,text,text) from public, anon;
grant execute on function public.diff_environments(uuid,text,text) to authenticated;
revoke execute on function public.distribution_by_token(text) from public, anon;
grant execute on function public.distribution_by_token(text) to service_role;
revoke execute on function public.import_bundle(uuid,text,jsonb,boolean) from public, anon;
grant execute on function public.import_bundle(uuid,text,jsonb,boolean) to authenticated, service_role;
revoke execute on function public.import_entries(uuid,text,text,jsonb,text) from public, anon;
grant execute on function public.import_entries(uuid,text,text,jsonb,text) to authenticated, service_role;
revoke execute on function public.key_tags(uuid,text) from public, anon;
grant execute on function public.key_tags(uuid,text) to authenticated, service_role;
revoke execute on function public.list_keys(uuid,text,translation_status,text,text,text,text,uuid,integer) from public, anon;
grant execute on function public.list_keys(uuid,text,translation_status,text,text,text,text,uuid,integer) to authenticated, service_role;
revoke execute on function public.merge_environments(uuid,text,text,text[]) from public, anon;
grant execute on function public.merge_environments(uuid,text,text,text[]) to authenticated;
revoke execute on function public.pre_translate_from_tm(uuid,text,text[],integer,integer) from public, anon;
grant execute on function public.pre_translate_from_tm(uuid,text,text[],integer,integer) to authenticated, service_role;
revoke execute on function public.project_stats(uuid) from public, anon;
grant execute on function public.project_stats(uuid) to authenticated, service_role;
revoke execute on function public.promote_environment(uuid,text,text) from public, anon;
grant execute on function public.promote_environment(uuid,text,text) to authenticated;
revoke execute on function public.report_cost_estimate(uuid,uuid,text,numeric,numeric) from public, anon;
grant execute on function public.report_cost_estimate(uuid,uuid,text,numeric,numeric) to authenticated, service_role;
revoke execute on function public.report_summary(uuid,uuid,text,date,date) from public, anon;
grant execute on function public.report_summary(uuid,uuid,text,date,date) to authenticated, service_role;
revoke execute on function public.status_counts(uuid,text,text[]) from public, anon;
grant execute on function public.status_counts(uuid,text,text[]) to authenticated, service_role;

-- The string guard returned no row for a delete made as a system change, which silently skipped the delete.
create or replace function public.guard_key_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if not public.is_system_change()
       and exists (select 1 from public.projects where id = old.project_id and archived_at is not null) then
      raise exception 'The project is archived and read-only';
    end if;
    return old;
  end if;
  if not public.is_system_change() then
    perform public.assert_project_active(new.project_id);
  end if;
  if tg_op = 'UPDATE' then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end $$;

drop type public.environment;
