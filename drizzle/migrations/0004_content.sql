-- Implements CNT-1..CNT-10 (data layer), CNT-13, CNT-14, PRJ-2, PRJ-6 and TEAM-8 enforcement
-- (openspec/changes/lokalize-platform-foundation/specs/localization-content).
-- Deviation: CNT-10 bulk RPCs, project_stats and promote_environment are defined here so all SQL stays in the schema group.

create type public.translation_status as enum ('untranslated', 'draft', 'ai', 'review', 'approved', 'rejected');

create or replace function public.is_system_change()
returns boolean language sql stable as $$ select coalesce(current_setting('lokalize.system_change', true), 'off') = 'on' $$;

create or replace function public.safe_uuid(_t text)
returns uuid language plpgsql immutable as $$
begin
  return _t::uuid;
exception when others then
  return null;
end $$;

create or replace function public.assert_project_active(_project uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if exists (select 1 from public.projects where id = _project and archived_at is not null) then
    raise exception 'The project is archived and read-only';
  end if;
end $$;

-- Keys ---------------------------------------------------------------------
create table public.keys (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  environment public.environment not null default 'production',
  name text not null check (char_length(name) between 1 and 255 and name ~ '^[A-Za-z0-9_.:/@-]+$'),
  source_text text not null default '',
  max_length int check (max_length is null or max_length > 0),
  plural boolean not null default false,
  context text not null default '',
  tags text[] not null default '{}',
  version int not null default 1,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, environment, name)
);
create index keys_list on public.keys(project_id, environment, name, id);
create index keys_name_trgm on public.keys using gin (name extensions.gin_trgm_ops);
create index keys_source_trgm on public.keys using gin (source_text extensions.gin_trgm_ops);
create index keys_tags on public.keys using gin (tags);
create index on public.keys(org_id);
grant select on public.keys to authenticated;
grant insert (org_id, project_id, environment, name, source_text, max_length, plural, context, tags) on public.keys to authenticated;
grant update (name, source_text, max_length, plural, context, tags) on public.keys to authenticated;
grant delete on public.keys to authenticated;
grant all on public.keys to service_role;
alter table public.keys enable row level security;
create policy "members read keys" on public.keys for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "key managers insert keys" on public.keys for insert to authenticated
  with check (public.has_permission(org_id, auth.uid(), 'keys.manage') and public.project_org(project_id) = org_id);
create policy "key managers update keys" on public.keys for update to authenticated
  using (public.has_permission(org_id, auth.uid(), 'keys.manage')) with check (public.has_permission(org_id, auth.uid(), 'keys.manage'));
create policy "key managers delete keys" on public.keys for delete to authenticated
  using (public.has_permission(org_id, auth.uid(), 'keys.manage'));

create or replace function public.guard_key_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system_change() then
    if tg_op = 'DELETE' then
      if exists (select 1 from public.projects where id = old.project_id and archived_at is not null) then
        raise exception 'The project is archived and read-only';
      end if;
      return old;
    end if;
    perform public.assert_project_active(new.project_id);
  end if;
  if tg_op = 'UPDATE' then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end $$;
create trigger guard_key_change before insert or update or delete on public.keys
  for each row execute function public.guard_key_change();

-- Translations ---------------------------------------------------------------
create table public.translations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  key_id uuid not null references public.keys(id) on delete cascade,
  locale text not null,
  value text not null default '',
  status public.translation_status not null default 'untranslated',
  author_id uuid,
  reviewer_id uuid,
  version int not null default 1,
  outdated boolean not null default false,
  low_confidence boolean not null default false,
  self_approved boolean not null default false,
  reject_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (key_id, locale)
);
create index translations_status_idx on public.translations(org_id, locale, status);
create index translations_project_status on public.translations(project_id, status);
create index translations_value_trgm on public.translations using gin (value extensions.gin_trgm_ops);
grant select on public.translations to authenticated;
grant all on public.translations to service_role;
alter table public.translations enable row level security;
create policy "members read translations" on public.translations for select to authenticated using (public.is_org_member(org_id, auth.uid()));

create or replace function public.guard_translation_change()
returns trigger language plpgsql as $$
begin
  if new.key_id <> old.key_id or new.locale <> old.locale or new.org_id <> old.org_id or new.project_id <> old.project_id then
    raise exception 'immutable column';
  end if;
  if new.value is distinct from old.value or new.status is distinct from old.status then
    if not public.is_system_change() and not (
      (old.status, new.status) in (
        ('untranslated', 'draft'), ('untranslated', 'ai'),
        ('draft', 'draft'), ('draft', 'review'), ('draft', 'untranslated'),
        ('ai', 'review'), ('ai', 'draft'), ('ai', 'untranslated'),
        ('review', 'approved'), ('review', 'rejected'), ('review', 'draft'), ('review', 'untranslated'),
        ('rejected', 'draft'), ('rejected', 'untranslated'),
        ('approved', 'draft'), ('approved', 'untranslated'))
    ) then
      raise exception 'Invalid status transition % -> %', old.status, new.status;
    end if;
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end $$;
create trigger guard_translation_change before update on public.translations
  for each row execute function public.guard_translation_change();

-- Seed one untranslated row per target locale (CNT-1, PRJ-5).
create or replace function public.seed_key_translations()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.translations(org_id, project_id, key_id, locale)
  select new.org_id, new.project_id, new.id, l.locale from public.project_locales l where l.project_id = new.project_id and not l.is_source;
  return new;
end $$;
create trigger seed_key_translations after insert on public.keys
  for each row execute function public.seed_key_translations();

create or replace function public.sync_locale_translations()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and not new.is_source then
    insert into public.translations(org_id, project_id, key_id, locale)
    select k.org_id, k.project_id, k.id, new.locale from public.keys k where k.project_id = new.project_id
    on conflict do nothing;
  elsif tg_op = 'DELETE' then
    delete from public.translations where project_id = old.project_id and locale = old.locale;
  end if;
  return null;
end $$;
create trigger sync_locale_translations after insert or delete on public.project_locales
  for each row execute function public.sync_locale_translations();

-- History (CNT-6) --------------------------------------------------------------
create table public.translation_history (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  org_id uuid not null references public.organizations(id) on delete cascade,
  translation_id uuid not null references public.translations(id) on delete cascade,
  key_id uuid not null,
  locale text not null,
  actor_id uuid,
  prev_value text not null,
  new_value text not null,
  prev_status public.translation_status not null,
  new_status public.translation_status not null,
  self_approved boolean not null default false,
  source text not null default 'edit',
  created_at timestamptz not null default now()
);
create index on public.translation_history(translation_id, seq);
create index on public.translation_history(org_id, created_at desc);
grant select on public.translation_history to authenticated;
grant all on public.translation_history to service_role;
alter table public.translation_history enable row level security;
create policy "members read history" on public.translation_history for select to authenticated using (public.is_org_member(org_id, auth.uid()));

create or replace function public.record_translation_history()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.value is distinct from old.value or new.status is distinct from old.status then
    insert into public.translation_history(org_id, translation_id, key_id, locale, actor_id, prev_value, new_value, prev_status, new_status, self_approved, source)
    values (new.org_id, new.id, new.key_id, new.locale, auth.uid(), old.value, new.value, old.status, new.status,
            new.status = 'approved' and new.self_approved, coalesce(current_setting('lokalize.change_source', true), 'edit'));
  end if;
  return null;
end $$;
create trigger record_translation_history after update on public.translations
  for each row execute function public.record_translation_history();

-- Source change invalidation (CNT-5) -------------------------------------------
create or replace function public.invalidate_on_source_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.source_text is distinct from old.source_text then
    perform set_config('lokalize.system_change', 'on', true);
    perform set_config('lokalize.change_source', 'source_change', true);
    update public.translations set status = 'review', outdated = true where key_id = new.id and value <> '';
    perform set_config('lokalize.system_change', 'off', true);
    perform set_config('lokalize.change_source', 'edit', true);
  end if;
  return null;
end $$;
create trigger invalidate_on_source_change after update of source_text on public.keys
  for each row execute function public.invalidate_on_source_change();

-- Comments (CNT-7) --------------------------------------------------------------
create table public.comments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  key_id uuid not null references public.keys(id) on delete cascade,
  locale text,
  parent_id uuid references public.comments(id) on delete cascade,
  author_id uuid not null default auth.uid(),
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  mentions uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  edited_at timestamptz
);
create index on public.comments(key_id, locale, created_at);
grant select on public.comments to authenticated;
grant insert (org_id, key_id, locale, parent_id, body, mentions) on public.comments to authenticated;
grant update (body) on public.comments to authenticated;
grant delete on public.comments to authenticated;
grant all on public.comments to service_role;
alter table public.comments enable row level security;
create policy "members read comments" on public.comments for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "non-viewers comment" on public.comments for insert to authenticated
  with check (
    author_id = auth.uid()
    and public.has_org_role(org_id, auth.uid(), array['owner','admin','manager','translator','reviewer']::public.org_role[])
    and exists (select 1 from public.keys k where k.id = key_id and k.org_id = comments.org_id));
create policy "authors edit comments" on public.comments for update to authenticated using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy "authors and admins delete comments" on public.comments for delete to authenticated
  using (author_id = auth.uid() or public.has_org_role(org_id, auth.uid(), array['owner','admin']::public.org_role[]));

create or replace function public.prepare_comment()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.mentions := coalesce((select array_agg(distinct u) from unnest(new.mentions) u where public.is_org_member(new.org_id, u)), '{}');
  else
    new.edited_at := now();
  end if;
  return new;
end $$;
create trigger prepare_comment before insert or update on public.comments
  for each row execute function public.prepare_comment();

-- QA (CNT-8) ---------------------------------------------------------------------
create or replace function public.placeholder_tokens(_text text)
returns table (token text, n bigint) language sql immutable as $$
  select tok, count(*) from (
    select '{' || m[1] || '}' as tok from regexp_matches(_text, '\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*[,}]', 'g') m
    union all
    select m[1] from regexp_matches(_text, '(%(?:\d+\$)?[sdifu@])', 'g') m
  ) x group by tok
$$;

create or replace function public.qa_findings(_translation uuid)
returns table (rule text, severity text, message text)
language plpgsql stable set search_path = public as $$
declare _t public.translations; _k public.keys;
begin
  select * into _t from public.translations where id = _translation;
  if not found or _t.value = '' then return; end if;
  select * into _k from public.keys where id = _t.key_id;
  return query
    select 'placeholder-missing', 'error', 'Missing placeholder ' || s.token
    from public.placeholder_tokens(_k.source_text) s
    left join public.placeholder_tokens(_t.value) tt on tt.token = s.token
    where coalesce(tt.n, 0) < s.n;
  if _k.max_length is not null and char_length(_t.value) > _k.max_length then
    return query select 'too-long', 'error', 'Length ' || char_length(_t.value) || ' exceeds maximum ' || _k.max_length;
  end if;
end $$;
grant execute on function public.qa_findings(uuid) to authenticated;

-- Editing and review RPCs (CNT-2..CNT-4) -------------------------------------------
create or replace function public.save_translation(_key uuid, _locale text, _value text, _expected int default null, _submit boolean default false)
returns public.translations language plpgsql security definer set search_path = public as $$
declare _k public.keys; _t public.translations; _v text := coalesce(_value, '');
begin
  select * into _k from public.keys where id = _key;
  if not found then raise exception 'Key not found'; end if;
  perform public.require_permission(_k.org_id, 'translations.edit');
  if not public.can_edit_locale(_k.org_id, auth.uid(), _k.project_id, _locale) then
    raise exception 'You are not assigned to this language' using errcode = '42501';
  end if;
  perform public.assert_project_active(_k.project_id);
  select * into _t from public.translations where key_id = _key and locale = _locale for update;
  if not found then raise exception 'Locale % is not a target of this project', _locale; end if;
  if _expected is not null and _t.version <> _expected then
    raise exception 'Version conflict' using errcode = '40001',
      detail = jsonb_build_object('value', _t.value, 'status', _t.status, 'version', _t.version)::text;
  end if;
  if _v = '' then
    update public.translations set value = '', status = 'untranslated', author_id = null, reviewer_id = null, outdated = false,
      low_confidence = false, self_approved = false, reject_reason = null where id = _t.id;
  else
    if _v <> _t.value or _t.status not in ('draft', 'ai') then
      update public.translations set value = _v, status = 'draft', author_id = auth.uid(), reviewer_id = null, outdated = false,
        low_confidence = false, self_approved = false, reject_reason = null where id = _t.id;
    end if;
    if _submit then
      update public.translations set status = 'review' where id = _t.id;
    end if;
  end if;
  select * into _t from public.translations where id = _t.id;
  return _t;
end $$;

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
      self_approved = (author_id = auth.uid()) where id = _id;
  else
    raise exception 'Decision must be approve or reject';
  end if;
  select * into _t from public.translations where id = _id;
  return _t;
end $$;

create or replace function public.restore_revision(_history uuid, _expected int default null)
returns public.translations language plpgsql security definer set search_path = public as $$
declare _h public.translation_history;
begin
  select * into _h from public.translation_history where id = _history;
  if not found or not public.is_org_member(_h.org_id, auth.uid()) then raise exception 'Revision not found'; end if;
  return public.save_translation(_h.key_id, _h.locale, _h.new_value, _expected, false);
end $$;

create or replace function public.bulk_submit_translations(_ids uuid[])
returns table (id uuid, ok boolean, error text) language plpgsql security definer set search_path = public as $$
declare _i uuid; _t public.translations;
begin
  if coalesce(array_length(_ids, 1), 0) > 1000 then raise exception 'Select at most 1000 items; narrow the filter'; end if;
  foreach _i in array _ids loop
    begin
      select * into _t from public.translations where translations.id = _i;
      perform public.save_translation(_t.key_id, _t.locale, _t.value, null, true);
      id := _i; ok := true; error := null; return next;
    exception when others then
      id := _i; ok := false; error := sqlerrm; return next;
    end;
  end loop;
end $$;

create or replace function public.bulk_review_translations(_ids uuid[], _decision text, _reason text default null)
returns table (id uuid, ok boolean, error text) language plpgsql security definer set search_path = public as $$
declare _i uuid;
begin
  if coalesce(array_length(_ids, 1), 0) > 1000 then raise exception 'Select at most 1000 items; narrow the filter'; end if;
  foreach _i in array _ids loop
    begin
      perform public.review_translation(_i, _decision, _reason, null);
      id := _i; ok := true; error := null; return next;
    exception when others then
      id := _i; ok := false; error := sqlerrm; return next;
    end;
  end loop;
end $$;

-- System writes for AI, import and promotion (service role only) ----------------------
create or replace function public.system_set_translation(_key uuid, _locale text, _value text, _status public.translation_status, _source text, _actor uuid default null, _low_confidence boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('lokalize.system_change', 'on', true);
  perform set_config('lokalize.change_source', coalesce(_source, 'system'), true);
  update public.translations set value = _value, status = _status, author_id = _actor, reviewer_id = null, outdated = false,
    low_confidence = _low_confidence, self_approved = false, reject_reason = null
  where key_id = _key and locale = _locale;
  perform set_config('lokalize.system_change', 'off', true);
  perform set_config('lokalize.change_source', 'edit', true);
end $$;
revoke execute on function public.system_set_translation(uuid, text, text, public.translation_status, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.system_set_translation(uuid, text, text, public.translation_status, text, uuid, boolean) to service_role;

-- Listing (CNT-9, CNT-14) ------------------------------------------------------------------
create or replace function public.list_keys(
  _project uuid, _env public.environment,
  _status public.translation_status default null, _locale text default null, _tag text default null, _q text default null,
  _after_name text default null, _after_id uuid default null, _limit int default 50)
returns table (key_id uuid, name text, source_text text, max_length int, plural boolean, tags text[], context text, updated_at timestamptz, translations jsonb)
language sql stable set search_path = public as $$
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
$$;
grant execute on function public.list_keys(uuid, public.environment, public.translation_status, text, text, text, text, uuid, int) to authenticated;

-- Derived project metrics (PRJ-2) -------------------------------------------------------------
create or replace function public.project_stats(_org uuid)
returns table (project_id uuid, org_id uuid, key_count bigint, locale_count bigint, progress int)
language sql stable set search_path = public as $$
  select p.id, p.org_id, k.cnt, l.cnt,
    coalesce(round(100.0 * a.cnt / nullif(k.cnt * l.cnt, 0)), 0)::int
  from public.projects p
  cross join lateral (select count(*) as cnt from public.keys k where k.project_id = p.id and k.environment = 'production') k
  cross join lateral (select count(*) as cnt from public.project_locales l where l.project_id = p.id and not l.is_source) l
  cross join lateral (
    select count(*) as cnt from public.translations t join public.keys kk on kk.id = t.key_id
    where t.project_id = p.id and kk.environment = 'production' and t.status = 'approved') a
  where p.org_id = _org
$$;
grant execute on function public.project_stats(uuid) to authenticated, service_role;

-- Promotion (PRJ-6) ------------------------------------------------------------------------------
create or replace function public.promote_environment(_project uuid, _from public.environment, _to public.environment)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _org uuid := public.project_org(_project); _sk public.keys; _pk public.keys; _tr public.translations;
  _created int := 0; _updated int := 0; _unchanged int := 0; _changed boolean; _isnew boolean; _n int;
begin
  if _org is null then raise exception 'Project not found'; end if;
  perform public.require_permission(_org, 'projects.configure');
  perform public.assert_project_active(_project);
  if not ((_from = 'staging' and _to = 'production') or (_from = 'dev' and _to = 'staging')) then
    raise exception 'Unsupported promotion path % -> %', _from, _to;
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
end $$;

revoke execute on function public.save_translation(uuid, text, text, int, boolean), public.review_translation(uuid, text, text, int),
  public.restore_revision(uuid, int), public.bulk_submit_translations(uuid[]), public.bulk_review_translations(uuid[], text, text),
  public.promote_environment(uuid, public.environment, public.environment), public.assert_project_active(uuid) from public, anon;
grant execute on function public.save_translation(uuid, text, text, int, boolean), public.review_translation(uuid, text, text, int),
  public.restore_revision(uuid, int), public.bulk_submit_translations(uuid[]), public.bulk_review_translations(uuid[], text, text),
  public.promote_environment(uuid, public.environment, public.environment) to authenticated;

-- Key assets (CNT-13) -------------------------------------------------------------------------------
create table public.key_assets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  key_id uuid not null references public.keys(id) on delete cascade,
  path text not null unique,
  content_type text not null check (content_type in ('image/png', 'image/jpeg')),
  size_bytes int not null check (size_bytes > 0 and size_bytes <= 5242880),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.key_assets(key_id);
grant select, insert, delete on public.key_assets to authenticated;
grant all on public.key_assets to service_role;
alter table public.key_assets enable row level security;
create policy "members read assets" on public.key_assets for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "key managers write assets" on public.key_assets for insert to authenticated
  with check (public.has_permission(org_id, auth.uid(), 'keys.manage') and split_part(path, '/', 1) = org_id::text);
create policy "key managers delete assets" on public.key_assets for delete to authenticated using (public.has_permission(org_id, auth.uid(), 'keys.manage'));

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('key-assets', 'key-assets', false, 5242880, array['image/png', 'image/jpeg'])
on conflict (id) do nothing;
create policy "members read key asset objects" on storage.objects for select to authenticated
  using (bucket_id = 'key-assets' and public.is_org_member(public.safe_uuid((storage.foldername(name))[1]), auth.uid()));
create policy "key managers insert key asset objects" on storage.objects for insert to authenticated
  with check (bucket_id = 'key-assets' and public.has_permission(public.safe_uuid((storage.foldername(name))[1]), auth.uid(), 'keys.manage'));
create policy "key managers update key asset objects" on storage.objects for update to authenticated
  using (bucket_id = 'key-assets' and public.has_permission(public.safe_uuid((storage.foldername(name))[1]), auth.uid(), 'keys.manage'));
create policy "key managers delete key asset objects" on storage.objects for delete to authenticated
  using (bucket_id = 'key-assets' and public.has_permission(public.safe_uuid((storage.foldername(name))[1]), auth.uid(), 'keys.manage'));
