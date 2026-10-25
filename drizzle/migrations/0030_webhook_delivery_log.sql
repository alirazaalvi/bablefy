-- Delivery log for webhooks and chat notifications: see what was sent, what failed and why, and send a delivery again.
create or replace function public.list_webhook_deliveries(_org uuid, _webhook uuid default null, _status text default null, _limit int default 25, _offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _total int; _rows jsonb;
begin
  perform public.require_permission(_org, 'org.manage');
  if _status is not null and _status not in ('pending', 'delivered', 'failed') then raise exception 'Unknown status'; end if;
  select count(*) into _total from public.webhook_deliveries d
    where d.org_id = _org and (_webhook is null or d.webhook_id = _webhook) and (_status is null or d.status = _status);
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) into _rows from (
    select d.id, d.webhook_id, regexp_replace(w.url, '^(https://[^/]+).*$', '\1') as host, d.event, d.status, d.attempts,
           d.response_status, d.last_error, d.created_at, d.delivered_at, d.next_attempt_at
    from public.webhook_deliveries d join public.webhooks w on w.id = d.webhook_id
    where d.org_id = _org and (_webhook is null or d.webhook_id = _webhook) and (_status is null or d.status = _status)
    order by d.created_at desc limit least(greatest(_limit, 1), 100) offset greatest(_offset, 0)) x;
  return jsonb_build_object('total', _total, 'rows', _rows);
end $$;

-- Queues a fresh copy of a delivery (the original stays in the log). Only for enabled webhooks.
create or replace function public.redeliver_webhook(_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare _d public.webhook_deliveries; _new uuid;
begin
  select * into _d from public.webhook_deliveries where id = _id;
  if not found then raise exception 'Delivery not found'; end if;
  perform public.require_permission(_d.org_id, 'org.manage');
  if _d.status = 'pending' then raise exception 'This delivery is still waiting to be sent'; end if;
  if not exists (select 1 from public.webhooks where id = _d.webhook_id and enabled) then
    raise exception 'The webhook is disabled';
  end if;
  insert into public.webhook_deliveries(org_id, webhook_id, event, payload) values (_d.org_id, _d.webhook_id, _d.event, _d.payload) returning id into _new;
  return _new;
end $$;
revoke execute on function public.list_webhook_deliveries(uuid, uuid, text, int, int), public.redeliver_webhook(uuid) from public, anon;
grant execute on function public.list_webhook_deliveries(uuid, uuid, text, int, int), public.redeliver_webhook(uuid) to authenticated;
