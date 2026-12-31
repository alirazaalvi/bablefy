-- Publish approvals only for projects that opt in. Existing connections are unchanged.
alter table public.repo_sync_configs
  add column auto_approval_pr boolean not null default false;
grant select (auto_approval_pr), insert (auto_approval_pr), update (auto_approval_pr)
  on public.repo_sync_configs to authenticated;

create index jobs_approval_sync_active on public.jobs (project_id, status, run_after, id)
  where kind = 'repo_sync' and payload @> '{"approval":true}'
    and status in ('queued', 'running');

create function public.queue_approved_github_pr()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  _cfg public.repo_sync_configs;
  _environment text;
  _payload jsonb;
begin
  if new.status <> 'approved' then return new; end if;
  if tg_op = 'UPDATE' then
    if old.status = 'approved' and new.value is not distinct from old.value then return new; end if;
  end if;
  select k.environment into _environment from public.keys k
    where k.id = new.key_id and k.org_id = new.org_id and k.project_id = new.project_id;
  if _environment is null or _environment is distinct from public.default_environment(new.org_id)
    then return new; end if;

  -- Serialize enqueues for this project. Updating the queued row also interlocks with job claims.
  select c.* into _cfg from public.repo_sync_configs c
    join public.projects p on p.id = c.project_id and p.org_id = c.org_id
    where c.project_id = new.project_id and c.org_id = new.org_id
      and p.archived_at is null and c.provider = 'github' and c.auto_approval_pr
      and c.token_ciphertext is not null and c.direction in ('push', 'both')
    for update of c;
  if not found then return new; end if;
  _payload := jsonb_build_object(
    'approval', true, 'direction', 'push', 'environment', _environment,
    'destination', jsonb_build_array(_cfg.repo, _cfg.branch, _cfg.path_pattern)
  );
  update public.jobs set payload = _payload
    where id = (
      select j.id from public.jobs j
      where j.project_id = new.project_id and j.org_id = new.org_id
        and j.kind = 'repo_sync' and j.status = 'queued' and j.payload @> '{"approval":true}'
      order by j.run_after, j.id limit 1
    ) and status = 'queued';
  if not found then
    insert into public.jobs(org_id, project_id, kind, payload, run_after)
      values (new.org_id, new.project_id, 'repo_sync', _payload, now() + interval '10 seconds');
  end if;
  return new;
end $$;
revoke execute on function public.queue_approved_github_pr() from public, anon, authenticated;
create trigger translations_queue_approved_github_pr
  after insert or update of status, value on public.translations
  for each row execute function public.queue_approved_github_pr();

-- Only one approval export per project may be running. Other job kinds retain their existing behavior.
create or replace function public.claim_jobs(_kind text, _limit int default 10)
returns setof public.jobs language plpgsql security definer set search_path = public as $$
begin
  if _kind = 'repo_sync' then
    perform pg_advisory_xact_lock(hashtext('bablefy.claim_approval_repo_sync'));
    -- A crashed worker must not block future approvals indefinitely. GitHub calls have a 90-second deadline.
    update public.jobs j
      set status = case when j.attempts >= 3 then 'failed' else 'queued' end,
          started_at = null,
          finished_at = case when j.attempts >= 3 then now() else null end,
          error = 'Approval sync worker stopped before completing the job'
      where j.kind = 'repo_sync' and j.status = 'running' and j.payload @> '{"approval":true}'
        and j.started_at < now() - interval '15 minutes';
  end if;
  return query
    update public.jobs j set status = 'running', started_at = now(), attempts = j.attempts + 1
    where j.id in (
      select q.id from public.jobs q
      where q.kind = _kind and q.status = 'queued' and q.run_after <= now()
        and (
          _kind <> 'repo_sync' or not (q.payload @> '{"approval":true}') or not exists (
            select 1 from public.jobs prior
            where prior.project_id = q.project_id and prior.kind = 'repo_sync'
              and prior.payload @> '{"approval":true}'
              and (
                prior.status = 'running' or
                (prior.status = 'queued' and (prior.run_after, prior.id) < (q.run_after, q.id))
              )
          )
        )
      order by q.run_after, q.id for update of q skip locked limit _limit
    )
    returning j.*;
end $$;
