-- Retention: tables that only ever grow are trimmed in small batches by a scheduled job. Audit logs, translation
-- history and usage events are kept: they are records, not working data.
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

  perform public.job_lease_release('maintenance');
  return _out;
end $$;
revoke execute on function public.run_maintenance() from public, anon, authenticated;
grant execute on function public.run_maintenance() to service_role;
