-- The assistant can be asked about any environment, not only the default one.
drop function public.ai_project_stats(uuid);
create function public.ai_project_stats(_project uuid, _env text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _e text := coalesce(_env, public.default_environment(public.project_org(_project)));
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'strings', (select count(*) from public.keys k where k.project_id = _project and k.environment = _e),
    'by_language', coalesce((
      select jsonb_object_agg(locale, counts) from (
        select t.locale, jsonb_object_agg(t.status, t.n) as counts from (
          select t.locale, t.status::text as status, count(*) as n
          from public.translations t join public.keys k on k.id = t.key_id
          where t.project_id = _project and k.environment = _e group by t.locale, t.status) t
        group by t.locale) l), '{}'::jsonb));
end $$;
revoke execute on function public.ai_project_stats(uuid, text) from public, anon, authenticated;
grant execute on function public.ai_project_stats(uuid, text) to service_role;
