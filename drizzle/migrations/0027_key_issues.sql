-- Issue links on strings: attach any tracker URL (GitHub, GitLab, Jira, Linear) to a key, so a translator's question
-- or a source-text bug is traceable. Creating the issue itself in the project's repository is done by the server.
create table public.key_issue_links (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  key_id uuid not null references public.keys(id) on delete cascade,
  url text not null check (url ~* '^https://' and char_length(url) <= 500),
  title text not null default '' check (char_length(title) <= 200),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (key_id, url)
);
create index on public.key_issue_links(org_id);
grant select on public.key_issue_links to authenticated;
grant all on public.key_issue_links to service_role;
alter table public.key_issue_links enable row level security;
create policy "members read issue links" on public.key_issue_links for select to authenticated using (public.is_org_member(org_id, auth.uid()));

create or replace function public.link_key_issue(_key uuid, _url text, _title text default '')
returns public.key_issue_links language plpgsql security definer set search_path = public as $$
declare _k public.keys; _l public.key_issue_links; _u text := btrim(coalesce(_url, ''));
begin
  select * into _k from public.keys where id = _key;
  if not found then raise exception 'Key not found'; end if;
  perform public.require_permission(_k.org_id, 'translations.edit');
  perform public.assert_project_active(_k.project_id);
  if _u !~* '^https://[^\s]+$' then raise exception 'Enter a full https:// issue URL'; end if;
  if (select count(*) from public.key_issue_links where key_id = _key) >= 20 then raise exception 'A string can have at most 20 linked issues'; end if;
  insert into public.key_issue_links(org_id, project_id, key_id, url, title)
    values (_k.org_id, _k.project_id, _key, _u, left(btrim(coalesce(_title, '')), 200))
    on conflict (key_id, url) do update set title = excluded.title
    returning * into _l;
  return _l;
end $$;

create or replace function public.unlink_key_issue(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _l public.key_issue_links;
begin
  select * into _l from public.key_issue_links where id = _id;
  if not found then raise exception 'Link not found'; end if;
  perform public.require_permission(_l.org_id, 'translations.edit');
  perform public.assert_project_active(_l.project_id);
  delete from public.key_issue_links where id = _id;
end $$;
revoke execute on function public.link_key_issue(uuid, text, text), public.unlink_key_issue(uuid) from public, anon;
grant execute on function public.link_key_issue(uuid, text, text), public.unlink_key_issue(uuid) to authenticated;
