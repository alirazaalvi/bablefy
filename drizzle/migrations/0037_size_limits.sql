-- Hard size limits at the database, so no client, import or API path can store unbounded text. NOT VALID applies the
-- limits to every new or changed row without rescanning existing data.
do $$
declare c record;
begin
  for c in select * from (values
    ('public.keys', 'keys_source_text_len', 'char_length(source_text) <= 100000'),
    ('public.keys', 'keys_context_len', 'char_length(context) <= 5000'),
    ('public.keys', 'keys_tags_len', 'cardinality(tags) <= 50'),
    ('public.translations', 'translations_value_len', 'char_length(value) <= 100000'),
    ('public.glossary_terms', 'glossary_terms_notes_len', 'char_length(notes) <= 2000'),
    ('public.translation_memory', 'tm_source_len', 'char_length(source_text) <= 20000'),
    ('public.translation_memory', 'tm_target_len', 'char_length(target_text) <= 20000')
  ) as v(tbl, name, expr)
  loop
    if not exists (select 1 from pg_constraint where conname = c.name) then
      execute format('alter table %s add constraint %I check (%s) not valid', c.tbl, c.name, c.expr);
    end if;
  end loop;
end $$;

-- Regular expressions with back-references can take exponential time; custom QA rules may not use them.
create or replace function public.qa_rules_validate() returns trigger language plpgsql as $$
begin
  if new.kind in ('forbidden_term', 'required_term', 'forbidden_regex', 'required_regex') and btrim(new.pattern) = '' then
    raise exception 'This rule needs a term or pattern';
  end if;
  if new.kind in ('forbidden_regex', 'required_regex') then
    if new.pattern ~ '\\[1-9]' then raise exception 'Back-references are not allowed in QA patterns'; end if;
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
