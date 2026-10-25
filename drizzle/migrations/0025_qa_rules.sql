-- Custom QA rules (Lokalise/Crowdin "QA checks"): project or organization wide checks beyond placeholders and length.
-- Findings with severity 'error' already block approval in review_translation, so a rule can be made blocking.
create table public.qa_rules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  locale text,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  kind text not null check (kind in ('forbidden_term', 'required_term', 'forbidden_regex', 'required_regex',
    'no_double_space', 'no_edge_space', 'same_end_punctuation', 'not_identical_to_source')),
  pattern text not null default '' check (char_length(pattern) <= 200),
  severity text not null default 'warning' check (severity in ('warning', 'error')),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create index on public.qa_rules(org_id, enabled);

create or replace function public.qa_rules_validate() returns trigger language plpgsql as $$
begin
  if new.kind in ('forbidden_term', 'required_term', 'forbidden_regex', 'required_regex') and btrim(new.pattern) = '' then
    raise exception 'This rule needs a term or pattern';
  end if;
  if new.kind in ('forbidden_regex', 'required_regex') then
    begin
      perform '' ~ new.pattern;
    exception when others then
      raise exception 'Invalid regular expression';
    end;
  end if;
  if new.project_id is not null and not exists (select 1 from public.projects where id = new.project_id and org_id = new.org_id) then
    raise exception 'Project not found';
  end if;
  if tg_op = 'INSERT' and (select count(*) from public.qa_rules where org_id = new.org_id) >= 100 then
    raise exception 'An organization can have at most 100 QA rules';
  end if;
  return new;
end $$;
create trigger qa_rules_validate before insert or update on public.qa_rules
  for each row execute function public.qa_rules_validate();

grant select, insert, update, delete on public.qa_rules to authenticated;
grant all on public.qa_rules to service_role;
alter table public.qa_rules enable row level security;
create policy "members read qa rules" on public.qa_rules for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "configurers write qa rules" on public.qa_rules for all to authenticated
  using (public.has_permission(org_id, auth.uid(), 'projects.configure'))
  with check (public.has_permission(org_id, auth.uid(), 'projects.configure'));

create or replace function public.qa_findings(_translation uuid)
returns table (rule text, severity text, message text)
language plpgsql stable set search_path = public as $$
declare _t public.translations; _k public.keys; _r public.qa_rules; _hit boolean; _msg text; _end text := '[.!?…:;。！？]';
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

  for _r in
    select * from public.qa_rules q
    where q.org_id = _t.org_id and q.enabled and (q.project_id is null or q.project_id = _t.project_id)
      and (q.locale is null or q.locale = _t.locale)
    order by q.created_at
  loop
    _hit := false; _msg := null;
    case _r.kind
      when 'forbidden_term' then
        _hit := position(lower(_r.pattern) in lower(_t.value)) > 0;
        _msg := 'Contains "' || _r.pattern || '"';
      when 'required_term' then
        _hit := position(lower(_r.pattern) in lower(_t.value)) = 0;
        _msg := 'Should contain "' || _r.pattern || '"';
      when 'forbidden_regex' then
        _hit := _t.value ~ _r.pattern;
        _msg := 'Matches the forbidden pattern ' || _r.pattern;
      when 'required_regex' then
        _hit := not (_t.value ~ _r.pattern);
        _msg := 'Does not match the required pattern ' || _r.pattern;
      when 'no_double_space' then
        _hit := _t.value ~ '[ \t]{2,}';
        _msg := 'Contains consecutive spaces';
      when 'no_edge_space' then
        _hit := _t.value ~ '^\s|\s$';
        _msg := 'Starts or ends with whitespace';
      when 'same_end_punctuation' then
        _hit := (substring(btrim(_k.source_text) from _end || '$') is distinct from substring(btrim(_t.value) from _end || '$'));
        _msg := 'Ending punctuation differs from the source';
      when 'not_identical_to_source' then
        _hit := _t.value = _k.source_text and char_length(_k.source_text) > 3;
        _msg := 'Is identical to the source text';
    end case;
    if _hit then
      rule := 'custom: ' || _r.name; severity := _r.severity; message := _r.name || ': ' || _msg;
      return next;
    end if;
  end loop;
end $$;
grant execute on function public.qa_findings(uuid) to authenticated;
