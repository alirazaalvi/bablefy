-- Implements GLS-1, GLS-3 (QA hook and term lookup), TM-1, TM-2, TM-4
-- (openspec/changes/lokalize-platform-foundation/specs/glossary-memory).

-- Glossary ----------------------------------------------------------------------
create table public.glossary_terms (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  term text not null check (char_length(btrim(term)) between 1 and 200),
  part_of_speech text not null default '',
  do_not_translate boolean not null default false,
  notes text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index glossary_terms_unique on public.glossary_terms(
  org_id, coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(term), part_of_speech);
create index on public.glossary_terms(org_id);
grant select on public.glossary_terms to authenticated;
grant insert (org_id, project_id, term, part_of_speech, do_not_translate, notes) on public.glossary_terms to authenticated;
grant update (term, part_of_speech, do_not_translate, notes) on public.glossary_terms to authenticated;
grant delete on public.glossary_terms to authenticated;
grant all on public.glossary_terms to service_role;
alter table public.glossary_terms enable row level security;
create policy "members read terms" on public.glossary_terms for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "glossary managers write terms" on public.glossary_terms for all to authenticated
  using (public.has_permission(org_id, auth.uid(), 'glossary.manage'))
  with check (public.has_permission(org_id, auth.uid(), 'glossary.manage') and (project_id is null or public.project_org(project_id) = org_id));

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger touch_glossary_terms before update on public.glossary_terms
  for each row execute function public.touch_updated_at();

create table public.glossary_term_translations (
  term_id uuid not null references public.glossary_terms(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  locale text not null,
  translation text not null check (char_length(btrim(translation)) > 0),
  primary key (term_id, locale)
);
create index on public.glossary_term_translations(org_id);
grant select, insert, update, delete on public.glossary_term_translations to authenticated;
grant all on public.glossary_term_translations to service_role;
alter table public.glossary_term_translations enable row level security;
create policy "members read term translations" on public.glossary_term_translations for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "glossary managers write term translations" on public.glossary_term_translations for all to authenticated
  using (public.has_permission(org_id, auth.uid(), 'glossary.manage'))
  with check (public.has_permission(org_id, auth.uid(), 'glossary.manage')
    and exists (select 1 from public.glossary_terms g where g.id = term_id and g.org_id = glossary_term_translations.org_id));

create or replace function public.glossary_terms_for(_project uuid, _locale text, _source text)
returns table (term text, translation text, do_not_translate boolean)
language sql stable set search_path = public as $$
  select g.term, gt.translation, g.do_not_translate
  from public.glossary_terms g
  left join public.glossary_term_translations gt on gt.term_id = g.id and gt.locale = _locale
  where (g.project_id is null or g.project_id = _project)
    and g.org_id = public.project_org(_project)
    and position(lower(g.term) in lower(_source)) > 0
    and (g.do_not_translate or gt.translation is not null)
$$;
grant execute on function public.glossary_terms_for(uuid, text, text) to authenticated, service_role;

-- QA with glossary rule (extends 0004) ------------------------------------------------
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
  return query
    select 'glossary-term', 'warning',
      case when g.do_not_translate then 'Keep "' || g.term || '" untranslated' else 'Expected "' || g.translation || '" for "' || g.term || '"' end
    from public.glossary_terms_for(_k.project_id, _t.locale, _k.source_text) g
    where position(lower(case when g.do_not_translate then g.term else g.translation end) in lower(_t.value)) = 0;
end $$;
grant execute on function public.qa_findings(uuid) to authenticated;

-- Translation memory -------------------------------------------------------------------
create table public.translation_memory (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  key_id uuid,
  source_locale text not null,
  target_locale text not null,
  source_text text not null,
  target_text text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index tm_one_per_key_locale on public.translation_memory(project_id, key_id, target_locale) where key_id is not null;
create unique index tm_dedupe_imported on public.translation_memory(org_id, source_locale, target_locale, md5(source_text), md5(target_text)) where key_id is null;
create index tm_lookup on public.translation_memory(org_id, source_locale, target_locale);
create index tm_source_trgm on public.translation_memory using gin (source_text extensions.gin_trgm_ops);
grant select, delete on public.translation_memory to authenticated;
grant insert (org_id, project_id, source_locale, target_locale, source_text, target_text) on public.translation_memory to authenticated;
grant all on public.translation_memory to service_role;
alter table public.translation_memory enable row level security;
create policy "members read tm" on public.translation_memory for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "glossary managers import tm" on public.translation_memory for insert to authenticated
  with check (public.has_permission(org_id, auth.uid(), 'glossary.manage') and key_id is null);
create policy "admins delete tm" on public.translation_memory for delete to authenticated
  using (public.has_org_role(org_id, auth.uid(), array['owner','admin']::public.org_role[]));

create or replace function public.capture_tm_segment()
returns trigger language plpgsql security definer set search_path = public as $$
declare _k public.keys; _src text;
begin
  if new.status = 'approved' and (old.status <> 'approved' or new.value is distinct from old.value) then
    select * into _k from public.keys where id = new.key_id;
    select source_locale into _src from public.projects where id = new.project_id;
    insert into public.translation_memory(org_id, project_id, key_id, source_locale, target_locale, source_text, target_text, created_by)
    values (new.org_id, new.project_id, new.key_id, _src, new.locale, _k.source_text, new.value, new.reviewer_id)
    on conflict (project_id, key_id, target_locale) where key_id is not null
    do update set source_text = excluded.source_text, target_text = excluded.target_text, source_locale = excluded.source_locale,
      created_by = excluded.created_by, updated_at = now();
  end if;
  return null;
end $$;
create trigger capture_tm_segment after update on public.translations
  for each row execute function public.capture_tm_segment();

-- Score is the Dice coefficient over trigrams (2s / (1 + s) for trigram similarity s), 0-100; identical text scores 100.
create or replace function public.tm_lookup(_org uuid, _source_locale text, _target_locale text, _text text, _threshold int default 70, _limit int default 5)
returns table (id uuid, source_text text, target_text text, score int, project_id uuid)
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Not a member of this organization'; end if;
  return query
    select m.id, m.source_text, m.target_text, m.score, m.project_id from (
      select tm.id, tm.source_text, tm.target_text, tm.project_id,
        case when tm.source_text = _text then 100
             else round(100 * 2 * similarity(tm.source_text, _text) / (1 + similarity(tm.source_text, _text)))::int end as score
      from public.translation_memory tm
      where tm.org_id = _org and tm.source_locale = _source_locale and tm.target_locale = _target_locale
        and tm.source_text % _text
    ) m
    where m.score >= _threshold
    order by m.score desc, m.target_text
    limit least(greatest(_limit, 1), 50);
end $$;
revoke execute on function public.tm_lookup(uuid, text, text, text, int, int) from public, anon;
grant execute on function public.tm_lookup(uuid, text, text, text, int, int) to authenticated, service_role;

create or replace function public.tm_stats(_org uuid)
returns table (segments bigint, locales bigint, last_updated timestamptz)
language sql stable set search_path = public as $$
  select count(*), count(distinct target_locale), max(updated_at) from public.translation_memory where org_id = _org
$$;
grant execute on function public.tm_stats(uuid) to authenticated, service_role;

create or replace function public.clear_translation_memory(_org uuid)
returns bigint language plpgsql security definer set search_path = public as $$
declare _n bigint;
begin
  if not public.has_org_role(_org, auth.uid(), array['owner', 'admin']::public.org_role[]) then
    raise exception 'Only an owner or admin can clear the translation memory';
  end if;
  delete from public.translation_memory where org_id = _org;
  get diagnostics _n = row_count;
  return _n;
end $$;
revoke execute on function public.clear_translation_memory(uuid) from public, anon;
grant execute on function public.clear_translation_memory(uuid) to authenticated;
