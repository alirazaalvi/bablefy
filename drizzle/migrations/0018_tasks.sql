-- Tasks (Lokalise "tasks", Crowdin "tasks"): assign a slice of a project's strings to people with a due date and
-- watch progress. Progress is derived from the live translation statuses, so nothing has to be kept in sync.
insert into public.permissions(key, description) values ('tasks.manage', 'Create, edit and close tasks') on conflict do nothing;

create or replace function public.default_role_permission(_role public.org_role, _perm text)
returns boolean language sql immutable as $$
  select case _role
    when 'owner' then true
    when 'admin' then _perm not in ('billing.manage', 'sso.manage')
    when 'manager' then _perm in ('projects.create','projects.configure','keys.manage','translations.edit','translations.approve','translations.ai','files.import','files.export','glossary.manage','tasks.manage')
    when 'translator' then _perm in ('translations.edit','translations.ai','files.export')
    when 'reviewer' then _perm in ('translations.approve','files.export')
    when 'viewer' then _perm in ('files.export')
  end
$$;
select public.seed_org_permissions(id) from public.organizations;

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  environment public.environment not null default 'production',
  kind text not null check (kind in ('translate', 'review')),
  locale text not null,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  status text not null default 'open' check (status in ('open', 'closed')),
  due_date date,
  created_by uuid,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create index on public.tasks(org_id, status, created_at desc);
create index on public.tasks(project_id);
create table public.task_assignees (
  task_id uuid not null references public.tasks(id) on delete cascade,
  user_id uuid not null,
  org_id uuid not null references public.organizations(id) on delete cascade,
  primary key (task_id, user_id)
);
create index on public.task_assignees(user_id);
create table public.task_items (
  task_id uuid not null references public.tasks(id) on delete cascade,
  translation_id uuid not null references public.translations(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  primary key (task_id, translation_id)
);
create index on public.task_items(translation_id);
alter table public.tasks enable row level security;
alter table public.task_assignees enable row level security;
alter table public.task_items enable row level security;
grant select on public.tasks, public.task_assignees, public.task_items to authenticated;
grant all on public.tasks, public.task_assignees, public.task_items to service_role;
create policy "members read tasks" on public.tasks for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "members read task assignees" on public.task_assignees for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "members read task items" on public.task_items for select to authenticated using (public.is_org_member(org_id, auth.uid()));

-- A translate task item is done once the string has a translation (not rejected); a review item once it is approved or rejected.
create or replace function public.task_item_done(_kind text, _status public.translation_status)
returns boolean language sql immutable as $$
  select case _kind when 'translate' then _status not in ('untranslated', 'rejected') else _status in ('approved', 'rejected') end
$$;

create or replace function public.create_task(
  _project uuid, _env public.environment, _kind text, _locale text, _title text, _description text, _due date,
  _assignees uuid[], _key_ids uuid[] default null)
returns uuid language plpgsql security definer set search_path = public as $$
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
end $$;

create or replace function public.update_task(_task uuid, _title text, _description text, _due date, _assignees uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare _t public.tasks; _a uuid;
begin
  select * into _t from public.tasks where id = _task for update;
  if not found then raise exception 'Task not found' using errcode = 'P0002'; end if;
  perform public.require_permission(_t.org_id, 'tasks.manage');
  if char_length(btrim(coalesce(_title, ''))) = 0 then raise exception 'Give the task a title' using errcode = '22023'; end if;
  foreach _a in array coalesce(_assignees, '{}') loop
    if not public.is_org_member(_t.org_id, _a) then raise exception 'Assignees must be members of the organization' using errcode = '22023'; end if;
  end loop;
  update public.tasks set title = btrim(_title), description = coalesce(_description, ''), due_date = _due where id = _task;
  delete from public.task_assignees where task_id = _task and not (user_id = any(coalesce(_assignees, '{}')));
  foreach _a in array coalesce(_assignees, '{}') loop
    insert into public.task_assignees(task_id, user_id, org_id) values (_task, _a, _t.org_id) on conflict do nothing;
    if found then
      perform public.notify(_t.org_id, _a, 'task_assigned', 'New task: ' || btrim(_title), '', '/tasks/' || _task, jsonb_build_object('task_id', _task));
    end if;
  end loop;
  perform public.write_audit(_t.org_id, 'task.updated', 'task', _task::text, jsonb_build_object('title', btrim(_title)));
end $$;

create or replace function public.set_task_status(_task uuid, _status text)
returns void language plpgsql security definer set search_path = public as $$
declare _t public.tasks;
begin
  if _status not in ('open', 'closed') then raise exception 'Status must be open or closed' using errcode = '22023'; end if;
  select * into _t from public.tasks where id = _task for update;
  if not found then raise exception 'Task not found' using errcode = 'P0002'; end if;
  perform public.require_permission(_t.org_id, 'tasks.manage');
  update public.tasks set status = _status, closed_at = case when _status = 'closed' then now() end where id = _task;
  perform public.write_audit(_t.org_id, 'task.' || case _status when 'closed' then 'closed' else 'reopened' end, 'task', _task::text, '{}');
end $$;

create or replace function public.list_tasks(_org uuid, _project uuid default null, _status text default 'open', _mine boolean default false)
returns table (id uuid, project_id uuid, project_name text, title text, kind text, locale text, status text, due_date date,
  created_at timestamptz, total bigint, done bigint, assignees jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Not a member of this organization' using errcode = '42501'; end if;
  return query
    select t.id, t.project_id, p.name, t.title, t.kind, t.locale, t.status, t.due_date, t.created_at,
      (select count(*) from public.task_items i where i.task_id = t.id),
      (select count(*) from public.task_items i join public.translations tr on tr.id = i.translation_id where i.task_id = t.id and public.task_item_done(t.kind, tr.status)),
      (select coalesce(jsonb_agg(jsonb_build_object('user_id', a.user_id, 'email', u.email, 'display_name', pr.display_name) order by u.email), '[]'::jsonb)
         from public.task_assignees a join auth.users u on u.id = a.user_id left join public.profiles pr on pr.id = a.user_id where a.task_id = t.id)
    from public.tasks t join public.projects p on p.id = t.project_id
    where t.org_id = _org and (_project is null or t.project_id = _project) and (_status is null or t.status = _status)
      and (not _mine or exists (select 1 from public.task_assignees a where a.task_id = t.id and a.user_id = auth.uid()))
    order by (t.due_date is null), t.due_date, t.created_at desc
    limit 200;
end $$;

create or replace function public.task_detail(_task uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _t public.tasks;
begin
  select * into _t from public.tasks where id = _task;
  if not found or not public.is_org_member(_t.org_id, auth.uid()) then raise exception 'Task not found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'id', _t.id, 'org_id', _t.org_id, 'project_id', _t.project_id, 'environment', _t.environment, 'kind', _t.kind, 'locale', _t.locale,
    'title', _t.title, 'description', _t.description, 'status', _t.status, 'due_date', _t.due_date, 'created_at', _t.created_at, 'closed_at', _t.closed_at,
    'project_name', (select name from public.projects where id = _t.project_id),
    'total', (select count(*) from public.task_items where task_id = _task),
    'done', (select count(*) from public.task_items i join public.translations tr on tr.id = i.translation_id where i.task_id = _task and public.task_item_done(_t.kind, tr.status)),
    'assignees', (select coalesce(jsonb_agg(jsonb_build_object('user_id', a.user_id, 'email', u.email, 'display_name', pr.display_name) order by u.email), '[]'::jsonb)
                  from public.task_assignees a join auth.users u on u.id = a.user_id left join public.profiles pr on pr.id = a.user_id where a.task_id = _task),
    'items', (select coalesce(jsonb_agg(x order by x->>'key'), '[]'::jsonb) from (
        select jsonb_build_object('translation_id', tr.id, 'key_id', k.id, 'key', k.name, 'source_text', k.source_text, 'value', tr.value,
               'status', tr.status, 'done', public.task_item_done(_t.kind, tr.status)) x
        from public.task_items i join public.translations tr on tr.id = i.translation_id join public.keys k on k.id = tr.key_id
        where i.task_id = _task order by k.name limit 300) s));
end $$;

revoke execute on function public.task_item_done(text, public.translation_status), public.create_task(uuid, public.environment, text, text, text, text, date, uuid[], uuid[]),
  public.update_task(uuid, text, text, date, uuid[]), public.set_task_status(uuid, text), public.list_tasks(uuid, uuid, text, boolean), public.task_detail(uuid) from public, anon;
grant execute on function public.task_item_done(text, public.translation_status), public.create_task(uuid, public.environment, text, text, text, text, date, uuid[], uuid[]),
  public.update_task(uuid, text, text, date, uuid[]), public.set_task_status(uuid, text), public.list_tasks(uuid, uuid, text, boolean), public.task_detail(uuid) to authenticated, service_role;
