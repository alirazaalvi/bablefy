-- Slack / Microsoft Teams notifications: a webhook can now deliver human-readable chat messages instead of signed JSON.
-- It reuses the existing queue, retries and SSRF checks. More events are published for it to announce.
alter table public.webhooks drop constraint if exists webhooks_events_check;
alter table public.webhooks add constraint webhooks_events_check check (
  cardinality(events) > 0 and events <@ array['translation.approved', 'translation.rejected', 'run.finished',
    'import.completed', 'suggestion.created', 'task.created']);
alter table public.webhooks add column format text not null default 'json' check (format in ('json', 'slack', 'teams'));
grant select (format) on public.webhooks to authenticated;

drop function public.create_webhook(uuid, text, text[]);
create or replace function public.create_webhook(_org uuid, _url text, _events text[], _format text default 'json')
returns jsonb language plpgsql security definer set search_path = public as $$
declare _id uuid; _secret text := 'whsec_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  perform public.require_permission(_org, 'org.manage');
  if _url !~* '^https://' then raise exception 'Webhook URL must use https'; end if;
  if not public.is_public_https_url(_url) then raise exception 'Webhook URL must be a public address, not a private or loopback host'; end if;
  if _format not in ('json', 'slack', 'teams') then raise exception 'Format must be json, slack or teams'; end if;
  insert into public.webhooks(org_id, url, events, secret, format) values (_org, _url, _events, _secret, _format) returning id into _id;
  return jsonb_build_object('id', _id, 'secret', _secret);
end $$;
revoke execute on function public.create_webhook(uuid, text, text[], text) from public, anon;
grant execute on function public.create_webhook(uuid, text, text[], text) to authenticated;

-- Events carry names as well as ids so a chat message can say what happened.
create or replace function public.webhook_on_translation()
returns trigger language plpgsql security definer set search_path = public as $$
declare _key text; _project text;
begin
  if new.status in ('approved', 'rejected') and old.status <> new.status then
    select k.name, p.name into _key, _project from public.keys k join public.projects p on p.id = k.project_id where k.id = new.key_id;
    perform public.enqueue_webhook(new.org_id,
      case new.status when 'approved' then 'translation.approved' else 'translation.rejected' end,
      jsonb_build_object('translation_id', new.id, 'key_id', new.key_id, 'locale', new.locale, 'project_id', new.project_id,
        'key', _key, 'project', _project) ||
        case when new.status = 'rejected' then jsonb_build_object('reason', new.reject_reason) else '{}'::jsonb end);
  end if;
  return null;
end $$;

create or replace function public.webhook_on_suggestion()
returns trigger language plpgsql security definer set search_path = public as $$
declare _key text; _project text;
begin
  select k.name, p.name into _key, _project from public.keys k join public.projects p on p.id = k.project_id where k.id = new.key_id;
  perform public.enqueue_webhook(new.org_id, 'suggestion.created',
    jsonb_build_object('suggestion_id', new.id, 'key_id', new.key_id, 'locale', new.locale, 'project_id', new.project_id,
      'key', _key, 'project', _project, 'value', left(new.value, 300)));
  return null;
end $$;
create trigger webhook_on_suggestion after insert on public.suggestions for each row execute function public.webhook_on_suggestion();

create or replace function public.webhook_on_task()
returns trigger language plpgsql security definer set search_path = public as $$
declare _project text;
begin
  select name into _project from public.projects where id = new.project_id;
  perform public.enqueue_webhook(new.org_id, 'task.created',
    jsonb_build_object('task_id', new.id, 'project_id', new.project_id, 'project', _project, 'title', new.title,
      'kind', new.kind, 'locale', new.locale, 'due_date', new.due_date));
  return null;
end $$;
create trigger webhook_on_task after insert on public.tasks for each row execute function public.webhook_on_task();
