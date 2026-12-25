-- Existing organizations RLS restricts UPDATE to owners and admins.
alter table public.organizations add column ai_screenshots boolean not null default false;

-- Use the organization default for background jobs that supply no environment.
-- The translation service calls this after permission and language checks.
create function public.ai_screenshot_assets(_org uuid, _project uuid, _keys uuid[], _environment text)
returns table(key_id uuid, path text, content_type text, size_bytes int)
language sql stable security invoker set search_path = public as $$
  select distinct on (k.id) k.id, a.path, a.content_type, a.size_bytes
  from public.organizations o
  join public.projects p on p.org_id = o.id
  join public.keys k on k.project_id = p.id and k.org_id = o.id
  join public.key_assets a on a.key_id = k.id and a.org_id = o.id and a.project_id = p.id
  where o.id = _org and o.ai_screenshots and p.id = _project and p.archived_at is null
    and k.id = any(_keys) and k.environment = coalesce(_environment, public.default_environment(_org))
    and a.size_bytes <= 2097152
    and starts_with(a.path, o.id::text || '/' || p.id::text || '/' || k.id::text || '/')
  order by k.id, a.created_at desc, a.id desc;
$$;
revoke all on function public.ai_screenshot_assets(uuid, uuid, uuid[], text) from public, anon, authenticated;
grant execute on function public.ai_screenshot_assets(uuid, uuid, uuid[], text) to service_role;
