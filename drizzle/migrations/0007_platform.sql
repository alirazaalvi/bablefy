-- Implements OPS-1..OPS-5, OPS-7, AUTH-7 and DASH-1..DASH-5 data layer
-- (openspec/changes/lokalize-platform-foundation/specs/platform-services, authentication, dashboard-analytics).

-- Helpers --------------------------------------------------------------------------
create or replace function public.strip_secrets(_j jsonb)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(key, value) filter (where key !~* '(secret|ciphertext|hash|token)'), '{}'::jsonb) from jsonb_each(_j)
$$;

create or replace function public.jsonb_diff(_a jsonb, _b jsonb)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(k, jsonb_build_object('from', _a->k, 'to', _b->k)), '{}'::jsonb)
  from jsonb_object_keys(_b) as k where _a->k is distinct from _b->k
$$;

-- Audit log (OPS-3) ---------------------------------------------------------------------
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  org_id uuid not null,
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id text,
  summary jsonb not null default '{}',
  ip text,
  self_approved boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.audit_log(org_id, created_at desc);
create index on public.audit_log(org_id, action);
grant select on public.audit_log to authenticated;
grant all on public.audit_log to service_role;
alter table public.audit_log enable row level security;
create policy "auditors read log" on public.audit_log for select to authenticated
  using (public.has_permission(org_id, auth.uid(), 'audit.read'));

create or replace function public.guard_audit_log()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('lokalize.allow_audit_delete', true), 'off') = 'on' then
    return old;
  end if;
  raise exception 'audit_log is append-only';
end $$;
create trigger guard_audit_log before update or delete on public.audit_log
  for each row execute function public.guard_audit_log();

create or replace function public.write_audit(_org uuid, _action text, _entity_type text, _entity_id text, _summary jsonb default '{}', _self_approved boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare _ip text;
begin
  if not exists (select 1 from public.organizations where id = _org) then return; end if;
  begin
    _ip := (current_setting('request.headers', true)::jsonb)->>'x-forwarded-for';
  exception when others then
    _ip := null;
  end;
  insert into public.audit_log(org_id, actor_id, action, entity_type, entity_id, summary, ip, self_approved)
  values (_org, auth.uid(), _action, _entity_type, _entity_id, coalesce(_summary, '{}'), _ip, _self_approved);
end $$;
revoke execute on function public.write_audit(uuid, text, text, text, jsonb, boolean) from public, anon, authenticated;

create or replace function public.audit_generic()
returns trigger language plpgsql security definer set search_path = public as $$
declare _row jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end); _sum jsonb; _entity text := tg_argv[0]; _idcol text := coalesce(tg_argv[1], 'id');
begin
  if tg_op = 'INSERT' then
    _sum := public.strip_secrets(_row);
  elsif tg_op = 'UPDATE' then
    _sum := public.jsonb_diff(public.strip_secrets(to_jsonb(old)), public.strip_secrets(to_jsonb(new)));
    if _sum = '{}'::jsonb then return null; end if;
  else
    _sum := public.strip_secrets(_row);
  end if;
  perform public.write_audit((_row->>'org_id')::uuid, _entity || '.' || case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end,
    _entity, _row->>_idcol, _sum);
  return null;
end $$;

create or replace function public.audit_organization()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.name is distinct from old.name then
    perform public.write_audit(new.id, 'org.renamed', 'organization', new.id::text, jsonb_build_object('from', old.name, 'to', new.name));
  end if;
  if new.plan is distinct from old.plan then
    perform public.write_audit(new.id, 'org.plan_changed', 'organization', new.id::text, jsonb_build_object('from', old.plan, 'to', new.plan));
  end if;
  if new.restrict_language_pairs is distinct from old.restrict_language_pairs then
    perform public.write_audit(new.id, 'org.updated', 'organization', new.id::text, jsonb_build_object('restrict_language_pairs', new.restrict_language_pairs));
  end if;
  return null;
end $$;
create trigger audit_organization after update on public.organizations for each row execute function public.audit_organization();

create or replace function public.audit_member()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.write_audit(new.org_id, 'member.added', 'member', new.user_id::text, jsonb_build_object('role', new.role));
  elsif tg_op = 'UPDATE' then
    if new.role is distinct from old.role then
      perform public.write_audit(new.org_id, 'member.role_changed', 'member', new.user_id::text, jsonb_build_object('from', old.role, 'to', new.role));
    end if;
  else
    perform public.write_audit(old.org_id, 'member.removed', 'member', old.user_id::text, jsonb_build_object('role', old.role));
  end if;
  return null;
end $$;
create trigger audit_member after insert or update or delete on public.organization_members for each row execute function public.audit_member();

create or replace function public.audit_project()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.write_audit(new.org_id, 'project.created', 'project', new.id::text, jsonb_build_object('name', new.name));
  elsif tg_op = 'UPDATE' then
    if old.archived_at is null and new.archived_at is not null then
      perform public.write_audit(new.org_id, 'project.archived', 'project', new.id::text, jsonb_build_object('name', new.name));
    elsif old.archived_at is not null and new.archived_at is null then
      perform public.write_audit(new.org_id, 'project.restored', 'project', new.id::text, jsonb_build_object('name', new.name));
    elsif new.name is distinct from old.name then
      perform public.write_audit(new.org_id, 'project.renamed', 'project', new.id::text, jsonb_build_object('from', old.name, 'to', new.name));
    end if;
  else
    perform public.write_audit(old.org_id, 'project.deleted', 'project', old.id::text, jsonb_build_object('name', old.name));
  end if;
  return null;
end $$;
create trigger audit_project after insert or update or delete on public.projects for each row execute function public.audit_project();

create or replace function public.audit_permission()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.allowed is distinct from old.allowed then
    perform public.write_audit(new.org_id, 'permission.changed', 'permission', new.role || ':' || new.permission,
      jsonb_build_object('role', new.role, 'permission', new.permission, 'from', old.allowed, 'to', new.allowed));
  end if;
  return null;
end $$;
create trigger audit_permission after update on public.role_permissions for each row execute function public.audit_permission();

create or replace function public.audit_key_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.projects where id = old.project_id) then
    perform public.write_audit(old.org_id, 'key.deleted', 'key', old.id::text, jsonb_build_object('name', old.name, 'environment', old.environment));
  end if;
  return null;
end $$;
create trigger audit_key_delete after delete on public.keys for each row execute function public.audit_key_delete();

create or replace function public.audit_self_approval()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'approved' and new.self_approved and old.status <> 'approved' then
    perform public.write_audit(new.org_id, 'translation.self_approved', 'translation', new.id::text,
      jsonb_build_object('key_id', new.key_id, 'locale', new.locale), true);
  end if;
  return null;
end $$;
create trigger audit_self_approval after update on public.translations for each row execute function public.audit_self_approval();

create or replace function public.audit_job()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind in ('import', 'export') then
    perform public.write_audit(new.org_id, new.kind || '.started', 'job', new.id::text, jsonb_build_object('project_id', new.project_id));
  end if;
  return null;
end $$;
create trigger audit_job after insert on public.jobs for each row execute function public.audit_job();

create trigger audit_provider after insert or update or delete on public.provider_configs for each row execute function public.audit_generic('provider');
create trigger audit_repo_sync after insert or update or delete on public.repo_sync_configs for each row execute function public.audit_generic('repo_sync', 'project_id');
create trigger audit_invitation after insert on public.invitations for each row execute function public.audit_generic('invitation');

-- Notifications (OPS-2) ------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null,
  kind text not null,
  title text not null,
  body text not null default '',
  link text,
  data jsonb not null default '{}',
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.notifications(user_id, created_at desc);
create index notifications_unread on public.notifications(user_id) where read_at is null;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant all on public.notifications to service_role;
alter table public.notifications enable row level security;
create policy "own notifications" on public.notifications for select to authenticated using (user_id = auth.uid());
create policy "mark own read" on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.notify(_org uuid, _user uuid, _kind text, _title text, _body text, _link text, _data jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if _user is null or _user = auth.uid() or not public.is_org_member(_org, _user) then return; end if;
  insert into public.notifications(org_id, user_id, kind, title, body, link, data) values (_org, _user, _kind, _title, coalesce(_body, ''), _link, coalesce(_data, '{}'));
end $$;
revoke execute on function public.notify(uuid, uuid, text, text, text, text, jsonb) from public, anon, authenticated;

create or replace function public.mark_notifications_read(_ids uuid[] default null)
returns void language sql security definer set search_path = public as $$
  update public.notifications set read_at = now() where user_id = auth.uid() and read_at is null and (_ids is null or id = any(_ids))
$$;
revoke execute on function public.mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;

create or replace function public.notify_comment()
returns trigger language plpgsql security definer set search_path = public as $$
declare _u uuid;
begin
  foreach _u in array new.mentions loop
    perform public.notify(new.org_id, _u, 'mention', 'You were mentioned in a comment', left(new.body, 200), '/strings',
      jsonb_build_object('key_id', new.key_id, 'locale', new.locale, 'comment_id', new.id));
  end loop;
  return null;
end $$;
create trigger notify_comment after insert on public.comments for each row execute function public.notify_comment();

create or replace function public.notify_translation()
returns trigger language plpgsql security definer set search_path = public as $$
declare _r uuid; _restrict boolean; _key text;
begin
  if new.status = old.status then return null; end if;
  select name into _key from public.keys where id = new.key_id;
  if new.status = 'rejected' then
    perform public.notify(new.org_id, new.author_id, 'translation_rejected', 'Translation rejected: ' || _key, coalesce(new.reject_reason, ''), '/strings',
      jsonb_build_object('key_id', new.key_id, 'locale', new.locale));
  elsif new.status = 'review' and not new.outdated then
    select restrict_language_pairs into _restrict from public.organizations where id = new.org_id;
    for _r in
      select m.user_id from public.organization_members m
      where m.org_id = new.org_id and m.role = 'reviewer'
        and (not _restrict or exists (select 1 from public.language_assignments a where a.project_id = new.project_id and a.user_id = m.user_id and a.target_locale = new.locale))
    loop
      perform public.notify(new.org_id, _r, 'review_requested', 'Review requested: ' || _key, new.locale, '/strings',
        jsonb_build_object('key_id', new.key_id, 'locale', new.locale));
    end loop;
  end if;
  return null;
end $$;
create trigger notify_translation after update on public.translations for each row execute function public.notify_translation();

create or replace function public.notify_run()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('succeeded', 'failed') and old.status not in ('succeeded', 'failed') and new.triggered_by is not null then
    perform public.notify(new.org_id, new.triggered_by, 'run_finished', 'Workflow run ' || new.status, coalesce(new.error, ''), '/workflows',
      jsonb_build_object('run_id', new.id, 'status', new.status));
  end if;
  return null;
end $$;
create trigger notify_run after update on public.workflow_runs for each row execute function public.notify_run();

create or replace function public.notify_invitation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'accepted' and old.status <> 'accepted' then
    perform public.notify(new.org_id, new.invited_by, 'invitation_accepted', new.email || ' joined the organization', '', '/team', jsonb_build_object('invitation_id', new.id));
  end if;
  return null;
end $$;
create trigger notify_invitation after update on public.invitations for each row execute function public.notify_invitation();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications, public.workflow_runs, public.workflow_run_steps;
  end if;
end $$;

-- Search (OPS-1) ---------------------------------------------------------------------------------
create index projects_name_trgm on public.projects using gin (name extensions.gin_trgm_ops);

create or replace function public.search_workspace(_org uuid, _q text)
returns table (type text, id uuid, title text, subtitle text, project_id uuid)
language plpgsql stable set search_path = public as $$
declare _p text;
begin
  if _q is null or char_length(btrim(_q)) < 2 then return; end if;
  _p := '%' || replace(replace(replace(btrim(_q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    (select 'project'::text, p.id, p.name, p.repo, p.id from public.projects p
      where p.org_id = _org and p.archived_at is null and p.name ilike _p order by p.name limit 20)
    union all
    (select 'key'::text, k.id, k.name, k.source_text, k.project_id from public.keys k
      where k.org_id = _org and (k.name ilike _p or k.source_text ilike _p) order by k.name limit 20)
    union all
    (select 'string'::text, t.id, t.value, k.name || ' · ' || t.locale, t.project_id from public.translations t
      join public.keys k on k.id = t.key_id where t.org_id = _org and t.value ilike _p order by t.updated_at desc limit 20);
end $$;
grant execute on function public.search_workspace(uuid, text) to authenticated;

-- API keys (OPS-4) ---------------------------------------------------------------------------------
create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  prefix text not null,
  key_hash text not null unique,
  scopes text[] not null,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.api_keys(org_id);
revoke all on public.api_keys from authenticated;
grant select (id, org_id, name, prefix, scopes, last_used_at, revoked_at, created_by, created_at) on public.api_keys to authenticated;
grant all on public.api_keys to service_role;
alter table public.api_keys enable row level security;
create policy "admins read api keys" on public.api_keys for select to authenticated using (public.has_permission(org_id, auth.uid(), 'org.manage'));
create trigger audit_api_key_created after insert on public.api_keys for each row execute function public.audit_generic('api_key');

create or replace function public.audit_api_key_revoke()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.revoked_at is null and new.revoked_at is not null then
    perform public.write_audit(new.org_id, 'api_key.revoked', 'api_key', new.id::text, jsonb_build_object('name', new.name, 'prefix', new.prefix));
  end if;
  return null;
end $$;
create trigger audit_api_key_revoke after update on public.api_keys for each row execute function public.audit_api_key_revoke();

create or replace function public.create_api_key(_org uuid, _name text, _scopes text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare _prefix text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8); _key text; _id uuid;
begin
  perform public.require_permission(_org, 'org.manage');
  if coalesce(array_length(_scopes, 1), 0) = 0 or not (_scopes <@ array['read', 'write']) then raise exception 'Invalid scope: use read and/or write'; end if;
  _key := 'lk_' || _prefix || '_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.api_keys(org_id, name, prefix, key_hash, scopes) values (_org, btrim(_name), _prefix, public.hash_token(_key), _scopes) returning id into _id;
  return jsonb_build_object('id', _id, 'key', _key, 'prefix', _prefix);
end $$;

create or replace function public.revoke_api_key(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _org uuid;
begin
  select org_id into _org from public.api_keys where id = _id;
  if _org is null then raise exception 'API key not found'; end if;
  perform public.require_permission(_org, 'org.manage');
  update public.api_keys set revoked_at = now() where id = _id and revoked_at is null;
end $$;

create or replace function public.authenticate_api_key(_key text)
returns table (org_id uuid, key_id uuid, scopes text[])
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  return query
    update public.api_keys k set last_used_at = now()
    where k.key_hash = public.hash_token(_key) and k.revoked_at is null
    returning k.org_id, k.id, k.scopes;
end $$;
revoke execute on function public.create_api_key(uuid, text, text[]), public.revoke_api_key(uuid), public.authenticate_api_key(text) from public, anon;
grant execute on function public.create_api_key(uuid, text, text[]), public.revoke_api_key(uuid) to authenticated;
grant execute on function public.authenticate_api_key(text) to service_role;

-- Webhooks (OPS-5) -------------------------------------------------------------------------------------
create or replace function public.is_public_https_url(_url text)
returns boolean language plpgsql immutable as $$
declare _host text;
begin
  _host := substring(lower(_url) from '^https://(?:[^@/]*@)?(\[[^\]]+\]|[^:/?#]+)');
  if _host is null then return false; end if;
  if _host = 'localhost' or _host like '%.localhost' or _host like '%.local' or _host like '%.internal' or _host like '[%' then return false; end if;
  if _host ~ '^(127\.|10\.|0\.|192\.168\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[01])\.)' then return false; end if;
  return true;
end $$;

create table public.webhooks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  url text not null check (url ~* '^https://'),
  events text[] not null check (cardinality(events) > 0 and events <@ array['translation.approved', 'run.finished', 'import.completed']),
  secret text not null,
  enabled boolean not null default true,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.webhooks(org_id);
revoke all on public.webhooks from authenticated;
grant select (id, org_id, url, events, enabled, created_by, created_at) on public.webhooks to authenticated;
grant update (url, events, enabled) on public.webhooks to authenticated;
grant delete on public.webhooks to authenticated;
grant all on public.webhooks to service_role;
alter table public.webhooks enable row level security;
create policy "admins read webhooks" on public.webhooks for select to authenticated using (public.has_permission(org_id, auth.uid(), 'org.manage'));
create policy "admins update webhooks" on public.webhooks for update to authenticated
  using (public.has_permission(org_id, auth.uid(), 'org.manage')) with check (public.has_permission(org_id, auth.uid(), 'org.manage') and public.is_public_https_url(url));
create policy "admins delete webhooks" on public.webhooks for delete to authenticated using (public.has_permission(org_id, auth.uid(), 'org.manage'));
create trigger audit_webhook after insert or update or delete on public.webhooks for each row execute function public.audit_generic('webhook');

create or replace function public.create_webhook(_org uuid, _url text, _events text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare _id uuid; _secret text := 'whsec_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  perform public.require_permission(_org, 'org.manage');
  if _url !~* '^https://' then raise exception 'Webhook URL must use https'; end if;
  if not public.is_public_https_url(_url) then raise exception 'Webhook URL must be a public address, not a private or loopback host'; end if;
  insert into public.webhooks(org_id, url, events, secret) values (_org, _url, _events, _secret) returning id into _id;
  return jsonb_build_object('id', _id, 'secret', _secret);
end $$;
revoke execute on function public.create_webhook(uuid, text, text[]) from public, anon;
grant execute on function public.create_webhook(uuid, text, text[]) to authenticated;

create table public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  webhook_id uuid not null references public.webhooks(id) on delete cascade,
  event text not null,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'delivered', 'failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  response_status int,
  last_error text,
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);
create index webhook_deliveries_due on public.webhook_deliveries(next_attempt_at) where status = 'pending';
create index on public.webhook_deliveries(org_id, created_at desc);
grant select on public.webhook_deliveries to authenticated;
grant all on public.webhook_deliveries to service_role;
alter table public.webhook_deliveries enable row level security;
create policy "admins read deliveries" on public.webhook_deliveries for select to authenticated using (public.has_permission(org_id, auth.uid(), 'org.manage'));

create or replace function public.enqueue_webhook(_org uuid, _event text, _payload jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.webhook_deliveries(org_id, webhook_id, event, payload)
  select _org, w.id, _event, _payload from public.webhooks w where w.org_id = _org and w.enabled and _event = any(w.events)
$$;
revoke execute on function public.enqueue_webhook(uuid, text, jsonb) from public, anon, authenticated;

create or replace function public.webhook_on_translation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'approved' and old.status <> 'approved' then
    perform public.enqueue_webhook(new.org_id, 'translation.approved', jsonb_build_object('translation_id', new.id, 'key_id', new.key_id, 'locale', new.locale, 'project_id', new.project_id));
  end if;
  return null;
end $$;
create trigger webhook_on_translation after update on public.translations for each row execute function public.webhook_on_translation();

create or replace function public.webhook_on_run()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('succeeded', 'failed') and old.status not in ('succeeded', 'failed') then
    perform public.enqueue_webhook(new.org_id, 'run.finished', jsonb_build_object('run_id', new.id, 'status', new.status, 'project_id', new.project_id));
  end if;
  return null;
end $$;
create trigger webhook_on_run after update on public.workflow_runs for each row execute function public.webhook_on_run();

create or replace function public.webhook_on_job()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'import' and new.status = 'succeeded' and old.status <> 'succeeded' then
    perform public.enqueue_webhook(new.org_id, 'import.completed', jsonb_build_object('job_id', new.id, 'project_id', new.project_id, 'result', new.result));
  end if;
  return null;
end $$;
create trigger webhook_on_job after update on public.jobs for each row execute function public.webhook_on_job();

create or replace function public.claim_webhook_deliveries(_limit int default 20)
returns setof public.webhook_deliveries language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  return query
    update public.webhook_deliveries d set locked_until = now() + interval '2 minutes'
    where d.id in (
      select id from public.webhook_deliveries where status = 'pending' and next_attempt_at <= now() and (locked_until is null or locked_until < now())
      order by next_attempt_at for update skip locked limit _limit)
    returning d.*;
end $$;

create or replace function public.complete_webhook_delivery(_id uuid, _http int, _error text)
returns void language plpgsql security definer set search_path = public as $$
declare _d public.webhook_deliveries; _n int;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into _d from public.webhook_deliveries where id = _id for update;
  if not found then raise exception 'Delivery not found'; end if;
  _n := _d.attempts + 1;
  if _http between 200 and 299 then
    update public.webhook_deliveries set status = 'delivered', attempts = _n, response_status = _http, delivered_at = now(), locked_until = null, last_error = null where id = _id;
  elsif _n >= 5 then
    update public.webhook_deliveries set status = 'failed', attempts = _n, response_status = _http, last_error = _error, locked_until = null where id = _id;
  else
    update public.webhook_deliveries set attempts = _n, response_status = _http, last_error = _error, locked_until = null,
      next_attempt_at = now() + make_interval(secs => 30 * power(2, _n)) where id = _id;
  end if;
end $$;
revoke execute on function public.claim_webhook_deliveries(int), public.complete_webhook_delivery(uuid, int, text) from public, anon, authenticated;
grant execute on function public.claim_webhook_deliveries(int), public.complete_webhook_delivery(uuid, int, text) to service_role;

-- SSO (AUTH-7) ------------------------------------------------------------------------------------------------
create table public.sso_connections (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null unique references public.organizations(id) on delete cascade,
  protocol text not null check (protocol in ('saml', 'oidc')),
  domains text[] not null check (cardinality(domains) > 0),
  metadata_url text,
  issuer text,
  client_id text,
  client_secret_ciphertext text,
  default_role public.org_role not null default 'viewer' check (default_role <> 'owner'),
  require_sso boolean not null default false,
  enabled boolean not null default true,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check ((protocol = 'saml' and metadata_url is not null) or (protocol = 'oidc' and issuer is not null and client_id is not null))
);
revoke all on public.sso_connections from authenticated;
grant select (id, org_id, protocol, domains, metadata_url, issuer, client_id, default_role, require_sso, enabled, created_at) on public.sso_connections to authenticated;
grant insert (org_id, protocol, domains, metadata_url, issuer, client_id, default_role, require_sso, enabled) on public.sso_connections to authenticated;
grant update (protocol, domains, metadata_url, issuer, client_id, default_role, require_sso, enabled) on public.sso_connections to authenticated;
grant delete on public.sso_connections to authenticated;
grant all on public.sso_connections to service_role;
alter table public.sso_connections enable row level security;
create policy "members read sso" on public.sso_connections for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "sso managers write" on public.sso_connections for all to authenticated
  using (public.has_permission(org_id, auth.uid(), 'sso.manage')) with check (public.has_permission(org_id, auth.uid(), 'sso.manage'));
create trigger audit_sso after insert or update or delete on public.sso_connections for each row execute function public.audit_generic('sso');

create or replace function public.guard_sso_connection()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select plan from public.organizations where id = new.org_id) <> 'Enterprise' then
    raise exception 'SSO requires the Enterprise plan';
  end if;
  new.domains := (select array_agg(distinct lower(btrim(d))) from unnest(new.domains) d);
  if exists (select 1 from public.sso_connections c where c.org_id <> new.org_id and c.domains && new.domains) then
    raise exception 'That domain is already configured by another organization';
  end if;
  return new;
end $$;
create trigger guard_sso_connection before insert or update on public.sso_connections for each row execute function public.guard_sso_connection();

create or replace function public.sso_lookup(_email text)
returns table (org_id uuid, connection_id uuid, protocol text, require_sso boolean)
language sql stable security definer set search_path = public as $$
  select c.org_id, c.id, c.protocol, c.require_sso from public.sso_connections c
  where c.enabled and lower(split_part(_email, '@', 2)) = any(c.domains)
$$;
create or replace function public.password_signin_allowed(_email text)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.sso_connections c where c.enabled and c.require_sso and lower(split_part(_email, '@', 2)) = any(c.domains))
$$;
create or replace function public.sso_provision(_user uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare _c public.sso_connections; _email text;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select email into _email from auth.users where id = _user;
  select * into _c from public.sso_connections c where c.enabled and lower(split_part(_email, '@', 2)) = any(c.domains);
  if not found then return null; end if;
  insert into public.organization_members(org_id, user_id, role) values (_c.org_id, _user, _c.default_role) on conflict do nothing;
  return _c.org_id;
end $$;
revoke execute on function public.sso_lookup(text), public.password_signin_allowed(text), public.sso_provision(uuid) from public;
grant execute on function public.sso_lookup(text), public.password_signin_allowed(text) to anon, authenticated, service_role;
grant execute on function public.sso_provision(uuid) to service_role;

-- Plan limits (OPS-7) ----------------------------------------------------------------------------------------------
create or replace function public.enforce_member_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare _limit int;
begin
  select pl.members into _limit from public.organizations o join public.plan_limits pl on pl.plan = o.plan where o.id = new.org_id;
  if _limit is not null and (select count(*) from public.organization_members where org_id = new.org_id) >= _limit then
    raise exception 'Plan limit reached: members (limit %)', _limit;
  end if;
  return new;
end $$;
create trigger enforce_member_limit before insert on public.organization_members for each row execute function public.enforce_member_limit();

create or replace function public.enforce_project_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare _limit int;
begin
  select pl.projects into _limit from public.organizations o join public.plan_limits pl on pl.plan = o.plan where o.id = new.org_id;
  if _limit is not null and (select count(*) from public.projects where org_id = new.org_id and archived_at is null) >= _limit then
    raise exception 'Plan limit reached: projects (limit %)', _limit;
  end if;
  return new;
end $$;
create trigger enforce_project_limit before insert on public.projects for each row execute function public.enforce_project_limit();

-- Audited redefinitions ----------------------------------------------------------------------------------------------
create or replace function public.clear_translation_memory(_org uuid)
returns bigint language plpgsql security definer set search_path = public as $$
declare _n bigint;
begin
  if not public.has_org_role(_org, auth.uid(), array['owner', 'admin']::public.org_role[]) then
    raise exception 'Only an owner or admin can clear the translation memory';
  end if;
  delete from public.translation_memory where org_id = _org;
  get diagnostics _n = row_count;
  perform public.write_audit(_org, 'tm.cleared', 'translation_memory', null, jsonb_build_object('deleted', _n));
  return _n;
end $$;

create or replace function public.delete_organization(_org uuid, _confirm text)
returns void language plpgsql security definer set search_path = public as $$
declare _name text;
begin
  if not public.has_org_role(_org, auth.uid(), array['owner']::public.org_role[]) then
    raise exception 'Only an owner can delete the organization';
  end if;
  select name into _name from public.organizations where id = _org;
  if _confirm is distinct from _name then
    raise exception 'Confirmation does not match the organization name';
  end if;
  if to_regclass('storage.objects') is not null then
    execute 'delete from storage.objects where (storage.foldername(name))[1] = $1' using _org::text;
  end if;
  perform set_config('lokalize.allow_audit_delete', 'on', true);
  delete from public.audit_log where org_id = _org;
  delete from public.organizations where id = _org;
  perform set_config('lokalize.allow_audit_delete', 'off', true);
end $$;

-- Dashboard aggregates (DASH-1..DASH-5) -----------------------------------------------------------------------------------
create or replace function public.word_count(_t text)
returns int language sql immutable as $$
  select case when btrim(coalesce(_t, '')) = '' then 0 else cardinality(regexp_split_to_array(btrim(_t), '\s+')) end
$$;

create index translations_org_status on public.translations(org_id, status);
alter index public.translation_history_org_id_created_at_idx rename to translation_history_org_created_at_idx;

create or replace function public.dashboard_kpis(_org uuid, _project uuid default null, _env public.environment default 'production')
returns table (total_keys bigint, total_words bigint, completion_pct int, pending_reviews bigint)
language sql stable set search_path = public as $$
  with k as (select id, source_text from public.keys where org_id = _org and environment = _env and (_project is null or project_id = _project)),
       t as (select tr.status from public.translations tr join k on k.id = tr.key_id)
  select (select count(*) from k),
         (select coalesce(sum(public.word_count(source_text)), 0)::bigint from k),
         coalesce(round(100.0 * (select count(*) from t where status = 'approved') / nullif((select count(*) from t), 0)), 0)::int,
         (select count(*) from t where status = 'review')
$$;

create or replace function public.dashboard_completion(_org uuid, _project uuid default null, _env public.environment default 'production')
returns table (locale text, approved bigint, total bigint, pct int)
language sql stable set search_path = public as $$
  select tr.locale, count(*) filter (where tr.status = 'approved'), count(*),
         coalesce(round(100.0 * count(*) filter (where tr.status = 'approved') / nullif(count(*), 0)), 0)::int
  from public.translations tr join public.keys k on k.id = tr.key_id
  where tr.org_id = _org and k.environment = _env and (_project is null or tr.project_id = _project)
  group by tr.locale order by tr.locale
$$;

create or replace function public.dashboard_throughput(_org uuid, _project uuid default null, _env public.environment default 'production', _weeks int default 8)
returns table (week_start date, ai_words bigint, human_words bigint)
language sql stable set search_path = public as $$
  select w::date,
         coalesce(a.ai, 0)::bigint,
         coalesce(a.human, 0)::bigint
  from generate_series(date_trunc('week', now())::date - (greatest(_weeks, 1) - 1) * 7, date_trunc('week', now())::date, interval '7 days') w
  left join (
    select date_trunc('week', h.created_at)::date as wk,
           sum(case when h.new_status = 'ai' then public.word_count(k.source_text) end) as ai,
           sum(case when h.new_status = 'approved' then public.word_count(k.source_text) end) as human
    from public.translation_history h join public.keys k on k.id = h.key_id
    where h.org_id = _org and k.environment = _env and (_project is null or k.project_id = _project)
    group by 1
  ) a on a.wk = w::date
  order by w
$$;

create or replace function public.dashboard_activity(_org uuid, _limit int default 20)
returns table (at timestamptz, actor_id uuid, actor_name text, action text, target text, detail text)
language sql stable set search_path = public as $$
  select x.at, x.actor_id, p.display_name, x.action, x.target, x.detail from (
    select h.created_at as at, h.actor_id,
           case h.new_status when 'approved' then 'approved' when 'rejected' then 'rejected' when 'ai' then 'ai_translated'
                when 'review' then 'submitted' when 'untranslated' then 'cleared' else 'saved' end as action,
           k.name as target, h.locale as detail
    from public.translation_history h join public.keys k on k.id = h.key_id where h.org_id = _org
    union all
    select k.created_at, k.created_by, 'key_created', k.name, k.environment::text from public.keys k where k.org_id = _org
    union all
    select j.finished_at, j.created_by, j.kind || '_completed', coalesce(j.project_id::text, ''), j.status from public.jobs j
      where j.org_id = _org and j.kind in ('import', 'export') and j.finished_at is not null
    union all
    select r.finished_at, r.triggered_by, 'run_completed', r.workflow_id::text, r.status from public.workflow_runs r
      where r.org_id = _org and r.finished_at is not null
  ) x left join public.profiles p on p.id = x.actor_id
  order by x.at desc
  limit least(greatest(_limit, 1), 50)
$$;

grant execute on function public.dashboard_kpis(uuid, uuid, public.environment), public.dashboard_completion(uuid, uuid, public.environment),
  public.dashboard_throughput(uuid, uuid, public.environment, int), public.dashboard_activity(uuid, int) to authenticated;
