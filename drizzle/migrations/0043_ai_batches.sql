-- Undo for AI runs. Every bulk translation, autopilot run, agent call and AI review that writes to translations is a batch;
-- each text or status change it made is recorded, and undo puts back only what is still exactly as the AI left it, so
-- anything a person edited afterwards is never touched.
create table public.ai_batches (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  source text not null check (source in ('bulk', 'autopilot', 'agent', 'review', 'workflow')),
  actor_id uuid,
  label text check (label is null or char_length(label) <= 120),
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid,
  last_undo jsonb
);
create index on public.ai_batches(project_id, created_at desc);
create index on public.ai_batches(created_at);
grant select on public.ai_batches to authenticated;
grant all on public.ai_batches to service_role;
alter table public.ai_batches enable row level security;
create policy "members read ai batches" on public.ai_batches for select to authenticated using (public.is_org_member(org_id, auth.uid()));

create table public.ai_batch_items (
  seq bigint generated always as identity primary key,
  batch_id uuid not null references public.ai_batches(id) on delete cascade,
  translation_id uuid not null references public.translations(id) on delete cascade,
  kind text not null check (kind in ('translate', 'approve')),
  prev_value text not null,
  prev_status public.translation_status not null,
  new_value text not null,
  new_status public.translation_status not null,
  reverted_at timestamptz
);
create index on public.ai_batch_items(batch_id, seq);
create index on public.ai_batch_items(translation_id);
grant all on public.ai_batch_items to service_role;
alter table public.ai_batch_items enable row level security;

create or replace function public.ai_batch_open(_org uuid, _project uuid, _source text, _actor uuid, _label text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  if not exists (select 1 from public.projects where id = _project and org_id = _org) then raise exception 'Project not found'; end if;
  insert into public.ai_batches(org_id, project_id, source, actor_id, label) values (_org, _project, _source, _actor, left(_label, 120)) returning id into _id;
  return _id;
end $$;

-- Records the change that was just made to a translation, read back from its history so the "before" is exact.
create or replace function public.ai_batch_note(_batch uuid, _translation uuid, _kind text)
returns boolean language plpgsql security definer set search_path = public as $$
declare _b public.ai_batches; _h public.translation_history;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into _b from public.ai_batches where id = _batch;
  if not found then raise exception 'Batch not found'; end if;
  select * into _h from public.translation_history where translation_id = _translation and org_id = _b.org_id order by seq desc limit 1;
  if not found then return false; end if;
  if (_h.prev_value, _h.prev_status) is not distinct from (_h.new_value, _h.new_status) then return false; end if;
  insert into public.ai_batch_items(batch_id, translation_id, kind, prev_value, prev_status, new_value, new_status)
  values (_batch, _translation, _kind, _h.prev_value, _h.prev_status, _h.new_value, _h.new_status);
  return true;
end $$;

create or replace function public.ai_batches_list(_org uuid, _project uuid, _limit int default 20)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Organization not found'; end if;
  if not exists (select 1 from public.projects where id = _project and org_id = _org) then raise exception 'Project not found'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select b.id, b.source, b.actor_id, b.label, b.created_at, b.undone_at, b.last_undo,
        count(i.*) filter (where i.kind = 'translate')::int as translated,
        count(i.*) filter (where i.kind = 'approve')::int as approved,
        count(i.*) filter (where i.reverted_at is not null)::int as reverted
      from public.ai_batches b left join public.ai_batch_items i on i.batch_id = b.id
      where b.org_id = _org and b.project_id = _project
      group by b.id order by b.created_at desc limit least(greatest(_limit, 1), 50)) x
    where x.translated + x.approved > 0), '[]'::jsonb);
end $$;

-- Puts back what is still exactly as the AI left it, newest change first; skips anything edited since.
create or replace function public.ai_batch_undo(_batch uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _b public.ai_batches; _i record; _t public.translations; _reverted int := 0; _kept int := 0; _summary jsonb;
begin
  select * into _b from public.ai_batches where id = _batch for update;
  if not found then raise exception 'Batch not found'; end if;
  perform public.require_permission(_b.org_id, 'translations.approve');
  perform public.assert_project_active(_b.project_id);
  for _i in select * from public.ai_batch_items where batch_id = _batch and reverted_at is null order by seq desc loop
    select * into _t from public.translations where id = _i.translation_id for update;
    if found and _t.value = _i.new_value and _t.status = _i.new_status then
      perform set_config('lokalize.system_change', 'on', true);
      perform set_config('lokalize.change_source', 'ai-undo', true);
      update public.translations set value = _i.prev_value, status = _i.prev_status, reviewer_id = null, self_approved = false, reject_reason = null
        where id = _i.translation_id;
      perform set_config('lokalize.system_change', 'off', true);
      perform set_config('lokalize.change_source', 'edit', true);
      update public.ai_batch_items set reverted_at = now() where seq = _i.seq;
      _reverted := _reverted + 1;
    else
      _kept := _kept + 1;
    end if;
  end loop;
  _summary := jsonb_build_object('reverted', _reverted, 'kept', _kept, 'at', now(), 'by', auth.uid());
  update public.ai_batches set undone_at = now(), undone_by = auth.uid(), last_undo = _summary where id = _batch;
  return _summary;
end $$;

create or replace function public.run_maintenance()
returns jsonb language plpgsql security definer set search_path = public as $$
declare _out jsonb := '{}'::jsonb; _n int;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  if not public.job_lease('maintenance', 600) then return jsonb_build_object('skipped', true); end if;

  delete from public.webhook_deliveries where ctid in (
    select ctid from public.webhook_deliveries
    where (status = 'delivered' and created_at < now() - interval '30 days') or (status = 'failed' and created_at < now() - interval '90 days') limit 5000);
  get diagnostics _n = row_count; _out := _out || jsonb_build_object('webhook_deliveries', _n);

  delete from public.jobs where ctid in (
    select ctid from public.jobs where status in ('succeeded', 'failed', 'canceled') and created_at < now() - interval '60 days' limit 5000);
  get diagnostics _n = row_count; _out := _out || jsonb_build_object('jobs', _n);

  delete from public.notifications where ctid in (
    select ctid from public.notifications where read_at is not null and read_at < now() - interval '90 days' limit 5000);
  get diagnostics _n = row_count; _out := _out || jsonb_build_object('notifications', _n);

  delete from public.rate_limits where bucket in (select bucket from public.rate_limits where window_start < now() - interval '2 days' limit 5000);
  get diagnostics _n = row_count; _out := _out || jsonb_build_object('rate_limits', _n);

  delete from public.ai_attempts where ctid in (select ctid from public.ai_attempts where updated_at < now() - interval '7 days' limit 5000);
  get diagnostics _n = row_count; _out := _out || jsonb_build_object('ai_attempts', _n);

  delete from public.ai_digests where ctid in (select ctid from public.ai_digests where sent_at < now() - interval '60 days' limit 5000);
  get diagnostics _n = row_count; _out := _out || jsonb_build_object('ai_digests', _n);

  delete from auth.refresh_tokens where ctid in (
    select ctid from auth.refresh_tokens where expires_at < now() - interval '7 days' or revoked_at < now() - interval '7 days' limit 5000);
  get diagnostics _n = row_count; _out := _out || jsonb_build_object('refresh_tokens', _n);

  delete from auth.password_resets where ctid in (
    select ctid from auth.password_resets where expires_at < now() - interval '7 days' or used_at < now() - interval '7 days' limit 5000);
  get diagnostics _n = row_count; _out := _out || jsonb_build_object('password_resets', _n);

  delete from auth.email_verifications where ctid in (
    select ctid from auth.email_verifications where expires_at < now() - interval '7 days' or used_at < now() - interval '7 days' limit 5000);
  get diagnostics _n = row_count; _out := _out || jsonb_build_object('email_verifications', _n);

  delete from auth.login_attempts where ctid in (select ctid from auth.login_attempts where at < now() - interval '2 days' limit 5000);
  get diagnostics _n = row_count; _out := _out || jsonb_build_object('login_attempts', _n);

  -- The undo window for AI runs is 30 days.
  delete from public.ai_batches where id in (select id from public.ai_batches where created_at < now() - interval '30 days' limit 2000);
  get diagnostics _n = row_count; _out := _out || jsonb_build_object('ai_batches', _n);

  perform public.job_lease_release('maintenance');
  return _out;
end $$;
revoke execute on function public.run_maintenance() from public, anon, authenticated;
grant execute on function public.run_maintenance() to service_role;

revoke execute on function public.ai_batch_open(uuid, uuid, text, uuid, text), public.ai_batch_note(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.ai_batch_open(uuid, uuid, text, uuid, text), public.ai_batch_note(uuid, uuid, text) to service_role;
revoke execute on function public.ai_batches_list(uuid, uuid, int), public.ai_batch_undo(uuid) from public, anon;
grant execute on function public.ai_batches_list(uuid, uuid, int), public.ai_batch_undo(uuid) to authenticated, service_role;
