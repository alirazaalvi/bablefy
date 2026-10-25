-- Suggestions and voting (Crowdin "suggestions", Lokalise contributors): anyone in the organization can propose a
-- translation for a string without touching the live one; members vote; an editor accepts the winner, which lands as
-- an ordinary draft so the existing review/approve flow still applies.
insert into public.permissions(key, description) values ('translations.suggest', 'Suggest translations and vote on them') on conflict do nothing;

create or replace function public.default_role_permission(_role public.org_role, _perm text)
returns boolean language sql immutable as $$
  select case _role
    when 'owner' then true
    when 'admin' then _perm not in ('billing.manage', 'sso.manage')
    when 'manager' then _perm in ('projects.create','projects.configure','keys.manage','translations.edit','translations.approve','translations.ai','translations.suggest','files.import','files.export','glossary.manage','tasks.manage','reports.read')
    when 'translator' then _perm in ('translations.edit','translations.ai','translations.suggest','files.export')
    when 'reviewer' then _perm in ('translations.approve','translations.suggest','files.export')
    when 'viewer' then _perm in ('translations.suggest','files.export')
  end
$$;
select public.seed_org_permissions(id) from public.organizations;

create table public.suggestions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  key_id uuid not null references public.keys(id) on delete cascade,
  locale text not null,
  value text not null check (char_length(btrim(value)) between 1 and 5000),
  author_id uuid not null,
  status text not null default 'open' check (status in ('open', 'accepted', 'rejected')),
  resolved_by uuid,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.suggestions(key_id, locale, status);
create index on public.suggestions(org_id, status, created_at desc);
create unique index suggestions_one_open_value on public.suggestions(key_id, locale, value) where status = 'open';

create table public.suggestion_votes (
  suggestion_id uuid not null references public.suggestions(id) on delete cascade,
  user_id uuid not null,
  org_id uuid not null references public.organizations(id) on delete cascade,
  vote smallint not null check (vote in (-1, 1)),
  primary key (suggestion_id, user_id)
);

grant select on public.suggestions, public.suggestion_votes to authenticated;
grant all on public.suggestions, public.suggestion_votes to service_role;
alter table public.suggestions enable row level security;
alter table public.suggestion_votes enable row level security;
create policy "members read suggestions" on public.suggestions for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "members read votes" on public.suggestion_votes for select to authenticated using (public.is_org_member(org_id, auth.uid()));

create or replace function public.add_suggestion(_key uuid, _locale text, _value text)
returns public.suggestions language plpgsql security definer set search_path = public as $$
declare _k public.keys; _s public.suggestions; _v text := btrim(coalesce(_value, ''));
begin
  select * into _k from public.keys where id = _key;
  if not found then raise exception 'Key not found'; end if;
  perform public.require_permission(_k.org_id, 'translations.suggest');
  perform public.assert_project_active(_k.project_id);
  if _v = '' then raise exception 'A suggestion cannot be empty'; end if;
  if char_length(_v) > 5000 then raise exception 'A suggestion is limited to 5000 characters'; end if;
  if not exists (select 1 from public.translations where key_id = _key and locale = _locale) then
    raise exception 'Locale % is not a target of this project', _locale;
  end if;
  if exists (select 1 from public.translations where key_id = _key and locale = _locale and value = _v) then
    raise exception 'This is already the current translation';
  end if;
  if exists (select 1 from public.suggestions where key_id = _key and locale = _locale and value = _v and status = 'open') then
    raise exception 'This suggestion already exists';
  end if;
  if (select count(*) from public.suggestions where key_id = _key and locale = _locale and status = 'open') >= 50 then
    raise exception 'Too many open suggestions for this string; resolve some first';
  end if;
  insert into public.suggestions(org_id, project_id, key_id, locale, value, author_id)
    values (_k.org_id, _k.project_id, _key, _locale, _v, auth.uid()) returning * into _s;
  return _s;
end $$;

create or replace function public.vote_suggestion(_id uuid, _vote int)
returns void language plpgsql security definer set search_path = public as $$
declare _s public.suggestions;
begin
  select * into _s from public.suggestions where id = _id;
  if not found then raise exception 'Suggestion not found'; end if;
  perform public.require_permission(_s.org_id, 'translations.suggest');
  if _s.status <> 'open' then raise exception 'This suggestion is already resolved'; end if;
  if _s.author_id = auth.uid() then raise exception 'You cannot vote on your own suggestion'; end if;
  if _vote not in (-1, 0, 1) then raise exception 'A vote is +1, -1 or 0 to withdraw'; end if;
  if _vote = 0 then
    delete from public.suggestion_votes where suggestion_id = _id and user_id = auth.uid();
  else
    insert into public.suggestion_votes(suggestion_id, user_id, org_id, vote) values (_id, auth.uid(), _s.org_id, _vote)
      on conflict (suggestion_id, user_id) do update set vote = excluded.vote;
  end if;
end $$;

-- Accepting writes the suggestion as a draft credited to its author; the existing review flow takes it from there.
create or replace function public.accept_suggestion(_id uuid)
returns public.translations language plpgsql security definer set search_path = public as $$
declare _s public.suggestions; _t public.translations;
begin
  select * into _s from public.suggestions where id = _id for update;
  if not found then raise exception 'Suggestion not found'; end if;
  perform public.require_permission(_s.org_id, 'translations.edit');
  if _s.status <> 'open' then raise exception 'This suggestion is already resolved'; end if;
  _t := public.save_translation(_s.key_id, _s.locale, _s.value, null, false);
  update public.translations set author_id = _s.author_id where id = _t.id returning * into _t;
  update public.suggestions set status = 'accepted', resolved_by = auth.uid(), resolved_at = now() where id = _id;
  return _t;
end $$;

-- Editors reject anyone's suggestion; the author may withdraw their own.
create or replace function public.reject_suggestion(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _s public.suggestions;
begin
  select * into _s from public.suggestions where id = _id for update;
  if not found then raise exception 'Suggestion not found'; end if;
  if _s.author_id <> auth.uid() then perform public.require_permission(_s.org_id, 'translations.edit'); end if;
  if not public.is_org_member(_s.org_id, auth.uid()) then raise exception 'Not a member' using errcode = '42501'; end if;
  if _s.status <> 'open' then raise exception 'This suggestion is already resolved'; end if;
  update public.suggestions set status = 'rejected', resolved_by = auth.uid(), resolved_at = now() where id = _id;
end $$;

create or replace function public.list_suggestions(_key uuid, _locale text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _org uuid;
begin
  select org_id into _org from public.keys where id = _key;
  if _org is null or not public.is_org_member(_org, auth.uid()) then raise exception 'Key not found'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id, 'value', s.value, 'author_id', s.author_id, 'created_at', s.created_at,
      'score', coalesce(v.score, 0), 'up', coalesce(v.up, 0), 'down', coalesce(v.down, 0),
      'my_vote', coalesce(v.mine, 0)
    ) order by coalesce(v.score, 0) desc, s.created_at)
    from public.suggestions s
    left join lateral (
      select sum(vote) as score, count(*) filter (where vote = 1) as up, count(*) filter (where vote = -1) as down,
             coalesce(max(vote) filter (where user_id = auth.uid()), 0) as mine
      from public.suggestion_votes where suggestion_id = s.id
    ) v on true
    where s.key_id = _key and s.locale = _locale and s.status = 'open'
  ), '[]'::jsonb);
end $$;

revoke execute on function public.add_suggestion(uuid, text, text), public.vote_suggestion(uuid, int), public.accept_suggestion(uuid),
  public.reject_suggestion(uuid), public.list_suggestions(uuid, text) from public, anon;
grant execute on function public.add_suggestion(uuid, text, text), public.vote_suggestion(uuid, int), public.accept_suggestion(uuid),
  public.reject_suggestion(uuid), public.list_suggestions(uuid, text) to authenticated;
