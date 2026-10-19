-- API keys can import files: import_entries now also accepts service-role calls (the REST layer scopes the key to
-- its organization and checks the key's write scope). Machine imports still only create drafts, never approvals.
create or replace function public.import_entries(_project uuid, _env public.environment, _locale text, _entries jsonb, _strategy text default 'keep')
returns jsonb language plpgsql security definer set search_path = public as $$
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
end $$;
revoke execute on function public.import_entries(uuid, public.environment, text, jsonb, text) from public, anon;
grant execute on function public.import_entries(uuid, public.environment, text, jsonb, text) to authenticated, service_role;

-- Fix: translations authored by nobody (API-key imports, machine translation) made `self_approved` NULL on approval,
-- which violated its NOT NULL constraint and made them impossible to approve.
create or replace function public.review_translation(_id uuid, _decision text, _reason text default null, _expected int default null)
returns public.translations language plpgsql security definer set search_path = public as $$
declare _t public.translations; _role public.org_role; _blocking text;
begin
  select * into _t from public.translations where id = _id for update;
  if not found then raise exception 'Translation not found'; end if;
  perform public.require_permission(_t.org_id, 'translations.approve');
  if not public.can_edit_locale(_t.org_id, auth.uid(), _t.project_id, _t.locale) then
    raise exception 'You are not assigned to this language' using errcode = '42501';
  end if;
  perform public.assert_project_active(_t.project_id);
  if _t.status <> 'review' then raise exception 'Only translations in review can be approved or rejected'; end if;
  if _expected is not null and _t.version <> _expected then
    raise exception 'Version conflict' using errcode = '40001', detail = jsonb_build_object('value', _t.value, 'status', _t.status, 'version', _t.version)::text;
  end if;
  if _decision = 'reject' then
    if btrim(coalesce(_reason, '')) = '' then raise exception 'A reason is required to reject a translation'; end if;
    insert into public.comments(org_id, key_id, locale, author_id, body) values (_t.org_id, _t.key_id, _t.locale, auth.uid(), btrim(_reason));
    update public.translations set status = 'rejected', reviewer_id = auth.uid(), reject_reason = btrim(_reason), self_approved = false where id = _id;
  elsif _decision = 'approve' then
    select role into _role from public.organization_members where org_id = _t.org_id and user_id = auth.uid();
    if _t.author_id = auth.uid() and _role not in ('owner', 'admin') then
      raise exception 'You cannot approve your own translation';
    end if;
    select string_agg(distinct f.rule, ', ') into _blocking from public.qa_findings(_id) f where f.severity = 'error';
    if _blocking is not null then raise exception 'Blocking QA findings: %', _blocking; end if;
    update public.translations set status = 'approved', reviewer_id = auth.uid(), reject_reason = null, outdated = false,
      self_approved = coalesce(author_id = auth.uid(), false) where id = _id;
  else
    raise exception 'Decision must be approve or reject';
  end if;
  select * into _t from public.translations where id = _id;
  return _t;
end $$;
revoke execute on function public.review_translation(uuid, text, text, int) from public, anon;
grant execute on function public.review_translation(uuid, text, text, int) to authenticated;
