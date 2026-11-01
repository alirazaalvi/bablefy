-- Learning from people: every time a person changes what the AI wrote, the correction is kept and fed back into later
-- translations and reviews of similar strings. Similar means by meaning when an embedding provider is configured
-- (cosine similarity over a stored vector) and by trigram otherwise. Corrections are low-volume, so the vectors are plain
-- arrays scored in SQL: no extension is needed and it behaves the same on every Postgres.
create or replace function public.cosine_similarity(_a real[], _b real[])
returns double precision language sql immutable parallel safe set search_path = public as $$
  select case when _a is null or _b is null or array_length(_a, 1) is distinct from array_length(_b, 1) then null
    else coalesce(sum(a * b) / nullif(sqrt(sum(a * a)) * sqrt(sum(b * b)), 0), 0) end
  from unnest(_a, _b) as t(a, b)
$$;

create table public.ai_corrections (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  translation_id uuid not null unique references public.translations(id) on delete cascade,
  key_id uuid not null,
  locale text not null,
  source_text text not null,
  ai_value text not null,
  final_value text not null,
  embedding real[],
  embedding_model text,
  embed_attempts int not null default 0,
  embed_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.ai_corrections(project_id, locale, updated_at desc);
create index on public.ai_corrections(created_at) where embedding is null;
-- The vectors are for the server only.
grant select (id, org_id, project_id, translation_id, key_id, locale, source_text, ai_value, final_value, created_at, updated_at)
  on public.ai_corrections to authenticated;
grant all on public.ai_corrections to service_role;
alter table public.ai_corrections enable row level security;
create policy "members read corrections" on public.ai_corrections for select to authenticated using (public.is_org_member(org_id, auth.uid()));

create or replace function public.capture_ai_correction()
returns trigger language plpgsql security definer set search_path = public as $$
declare _src text;
begin
  if old.status <> 'ai' or new.value is not distinct from old.value or new.value = '' or old.value = '' or public.is_system_change() then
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
create trigger capture_ai_correction after update on public.translations
  for each row execute function public.capture_ai_correction();

-- Corrections people made before this existed (last 90 days).
insert into public.ai_corrections(org_id, project_id, translation_id, key_id, locale, source_text, ai_value, final_value, created_at, updated_at)
select distinct on (t.id) t.org_id, t.project_id, t.id, t.key_id, t.locale, left(k.source_text, 2000), left(h1.new_value, 2000), left(h2.new_value, 2000), h2.created_at, h2.created_at
from public.translation_history h1
join public.translations t on t.id = h1.translation_id
join public.keys k on k.id = t.key_id
join lateral (select * from public.translation_history h where h.translation_id = h1.translation_id and h.seq > h1.seq order by h.seq limit 1) h2 on true
where h1.new_status = 'ai' and h2.prev_status = 'ai' and h2.source = 'edit' and h2.new_value <> h1.new_value and h2.new_value <> ''
  and h1.new_value <> '' and h2.created_at > now() - interval '90 days'
order by t.id, h2.created_at desc
on conflict (translation_id) do nothing;

-- The most relevant earlier corrections for a string. With a query vector, rows that have one are ranked by meaning; the
-- rest by trigram similarity. A candidate pool of the newest 1000 keeps it fast.
create or replace function public.ai_similar_corrections(_project uuid, _locale text, _text text, _query real[], _limit int default 3)
returns table (source_text text, ai_value text, final_value text, score int)
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  return query
    select s.source_text, s.ai_value, s.final_value, s.score from (
      select c.source_text, c.ai_value, c.final_value,
        case when _query is not null and c.embedding is not null
             then round(100 * greatest(public.cosine_similarity(c.embedding, _query), 0))::int
             else round(100 * similarity(c.source_text, _text))::int end as score,
        (_query is not null and c.embedding is not null) as semantic
      from (select * from public.ai_corrections where project_id = _project and locale = _locale
            order by updated_at desc limit 1000) c
    ) s
    where s.score >= case when s.semantic then 55 else 30 end
    order by s.score desc limit least(greatest(_limit, 1), 10);
end $$;

-- Work for the embedding job, and its results.
create or replace function public.ai_embed_work(_limit int default 50)
returns table (id uuid, org_id uuid, source_text text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  return query select c.id, c.org_id, c.source_text from public.ai_corrections c
    where c.embedding is null and c.embed_attempts < 3 and (c.embed_checked_at is null or c.embed_checked_at < now() - interval '1 hour')
    order by c.created_at limit least(greatest(_limit, 1), 200);
end $$;

create or replace function public.ai_embed_store(_items jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare _n int;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  update public.ai_corrections c set embedding = v.embedding, embedding_model = v.model
  from (select (e->>'id')::uuid as id, e->>'model' as model,
               (select array_agg(x::real order by o) from jsonb_array_elements_text(e->'embedding') with ordinality as t(x, o)) as embedding
        from jsonb_array_elements(_items) e) v
  where c.id = v.id and v.embedding is not null and array_length(v.embedding, 1) between 8 and 4096;
  get diagnostics _n = row_count;
  return _n;
end $$;

-- `_count` false means the organization simply has no embedding provider; it is looked at again in an hour without
-- using up the row's attempts.
create or replace function public.ai_embed_fail(_ids uuid[], _count boolean default true)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  update public.ai_corrections set embed_checked_at = now(), embed_attempts = embed_attempts + case when _count then 1 else 0 end
  where id = any(_ids);
end $$;

create or replace function public.ai_corrections_stats(_org uuid, _project uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Organization not found'; end if;
  if not exists (select 1 from public.projects where id = _project and org_id = _org) then raise exception 'Project not found'; end if;
  return (select jsonb_build_object('total', count(*), 'embedded', count(*) filter (where embedding is not null),
    'languages', count(distinct locale), 'latest', max(updated_at))
    from public.ai_corrections where project_id = _project);
end $$;

revoke execute on function public.cosine_similarity(real[], real[]), public.capture_ai_correction(),
  public.ai_similar_corrections(uuid, text, text, real[], int), public.ai_embed_work(int), public.ai_embed_store(jsonb),
  public.ai_embed_fail(uuid[], boolean), public.ai_corrections_stats(uuid, uuid) from public, anon, authenticated;
grant execute on function public.cosine_similarity(real[], real[]), public.ai_similar_corrections(uuid, text, text, real[], int),
  public.ai_embed_work(int), public.ai_embed_store(jsonb), public.ai_embed_fail(uuid[], boolean) to service_role;
grant execute on function public.ai_corrections_stats(uuid, uuid) to authenticated, service_role;
