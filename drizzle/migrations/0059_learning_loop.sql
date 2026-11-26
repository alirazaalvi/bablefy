-- Learning from corrections only noticed edits to translations still in the "ai" status. Workflows send AI output
-- straight to review or draft, and people submit before they fix, so many corrections were lost. What counts now is
-- whether the text a person replaced was written by a model, whatever its status. ai_generations records that.

create or replace function public.capture_ai_correction()
returns trigger language plpgsql security definer set search_path = public as $$
declare _src text;
begin
  if new.value is not distinct from old.value or new.value = '' or old.value = '' or public.is_system_change() then
    return null;
  end if;
  -- "ai" status also covers translation-memory matches the pipeline applied, which are worth correcting too.
  if old.status <> 'ai' and not exists (
    select 1 from public.ai_generations g where g.translation_id = new.id and g.via = 'model' and g.value = old.value
  ) then
    return null;
  end if;
  select left(source_text, 2000) into _src from public.keys where id = new.key_id;
  if _src is null then return null; end if;
  -- Reaching here again means the AI rewrote the text and a person corrected that too: the row holds the latest pair.
  insert into public.ai_corrections(org_id, project_id, translation_id, key_id, locale, source_text, ai_value, final_value)
  values (new.org_id, new.project_id, new.id, new.key_id, new.locale, _src, left(old.value, 2000), left(new.value, 2000))
  on conflict (translation_id) do update set source_text = excluded.source_text, ai_value = excluded.ai_value,
    final_value = excluded.final_value, updated_at = now(),
    embedding = case when public.ai_corrections.source_text = excluded.source_text then public.ai_corrections.embedding end;
  -- Keep the newest 2000 per project and language: retrieval scans them.
  delete from public.ai_corrections where id in (
    select id from public.ai_corrections where project_id = new.project_id and locale = new.locale
    order by updated_at desc offset 2000);
  return null;
end $$;

-- How often people change what the AI wrote: of the texts AI wrote in the last 90 days, how many a person later
-- replaced, at any status. Feeds the confidence score.
create or replace function public.ai_locale_edit_rate(_project uuid, _locale text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _samples int; _edited int;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select count(*), count(*) filter (where exists (
    select 1 from public.translation_history h2
    where h2.translation_id = h1.translation_id and h2.seq > h1.seq and h2.source = 'edit'
      and h2.prev_value = h1.new_value and h2.new_value <> h1.new_value and h2.new_value <> ''))
  into _samples, _edited
  from public.translation_history h1 join public.translations t on t.id = h1.translation_id
  where t.project_id = _project and t.locale = _locale and h1.created_at > now() - interval '90 days'
    and h1.source <> 'edit' and h1.new_value <> h1.prev_value and h1.new_value <> ''
    and (h1.new_status = 'ai' or exists (
      select 1 from public.ai_generations g where g.translation_id = h1.translation_id and g.via = 'model' and g.value = h1.new_value));
  return jsonb_build_object('samples', _samples, 'edited', _edited);
end $$;

-- Recover the corrections that were missed in the last 90 days. The embedding job picks them up.
insert into public.ai_corrections(org_id, project_id, translation_id, key_id, locale, source_text, ai_value, final_value, created_at, updated_at)
select distinct on (t.id) t.org_id, t.project_id, t.id, t.key_id, t.locale, left(k.source_text, 2000),
  left(h.prev_value, 2000), left(h.new_value, 2000), h.created_at, h.created_at
from public.translation_history h
join public.translations t on t.id = h.translation_id
join public.keys k on k.id = t.key_id
where h.source = 'edit' and h.prev_value <> '' and h.new_value <> '' and h.new_value <> h.prev_value
  and h.created_at > now() - interval '90 days'
  and exists (select 1 from public.ai_generations g where g.translation_id = t.id and g.via = 'model' and g.value = h.prev_value
              and g.created_at <= h.created_at)
order by t.id, h.created_at desc
on conflict (translation_id) do nothing;
