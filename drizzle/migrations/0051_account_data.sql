-- Self-service account data: a person can download what the product holds about them and delete their own account.
-- Both run as the service role after the server has re-checked the person's password; neither is callable by users.

-- Everything personal the product holds, as one JSON document. Secrets (password hashes, key hashes, tokens) are never
-- included; API keys appear by name and prefix only.
create or replace function public.account_export(_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  if not exists (select 1 from auth.users where id = _user) then raise exception 'User not found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'exported_at', now(),
    'account', (select jsonb_build_object('id', u.id, 'email', u.email, 'created_at', u.created_at) from auth.users u where u.id = _user),
    'profile', (select jsonb_build_object('display_name', p.display_name, 'created_at', p.created_at) from public.profiles p where p.id = _user),
    'memberships', coalesce((select jsonb_agg(jsonb_build_object('organization', o.name, 'role', m.role, 'joined_at', m.created_at) order by m.created_at)
        from public.organization_members m join public.organizations o on o.id = m.org_id where m.user_id = _user), '[]'::jsonb),
    'comments', coalesce((select jsonb_agg(jsonb_build_object('key', k.name, 'locale', c.locale, 'body', c.body, 'created_at', c.created_at) order by c.created_at)
        from (select * from public.comments where author_id = _user order by created_at desc limit 5000) c join public.keys k on k.id = c.key_id), '[]'::jsonb),
    'suggestions', coalesce((select jsonb_agg(jsonb_build_object('key', k.name, 'locale', s.locale, 'value', s.value, 'status', s.status, 'created_at', s.created_at) order by s.created_at)
        from (select * from public.suggestions where author_id = _user order by created_at desc limit 5000) s join public.keys k on k.id = s.key_id), '[]'::jsonb),
    'translation_changes', (select count(*) from public.translation_history where actor_id = _user),
    'api_keys', coalesce((select jsonb_agg(jsonb_build_object('name', a.name, 'prefix', a.prefix, 'scopes', a.scopes, 'created_at', a.created_at, 'revoked_at', a.revoked_at) order by a.created_at)
        from public.api_keys a where a.created_by = _user), '[]'::jsonb),
    'activity', coalesce((select jsonb_agg(jsonb_build_object('action', l.action, 'entity', l.entity_type, 'at', l.created_at) order by l.created_at desc)
        from (select * from public.audit_log where actor_id = _user order by created_at desc limit 1000) l), '[]'::jsonb)
  );
end $$;

-- Deletes the account. Refused while the person is the only owner of an organization that has other members (they would
-- be left without one; transfer ownership first). Organizations the person is alone in go with them. What they wrote in
-- shared organizations stays with those organizations, no longer tied to an account.
create or replace function public.account_delete(_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _email text; _blocking text;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select email into _email from auth.users where id = _user;
  if not found then raise exception 'User not found' using errcode = 'P0002'; end if;
  select string_agg(o.name, ', ') into _blocking
  from public.organization_members m join public.organizations o on o.id = m.org_id
  where m.user_id = _user and m.role = 'owner'
    and not exists (select 1 from public.organization_members x where x.org_id = m.org_id and x.role = 'owner' and x.user_id <> _user)
    and exists (select 1 from public.organization_members x where x.org_id = m.org_id and x.user_id <> _user);
  if _blocking is not null then
    raise exception 'You are the only owner of % and it has other members. Make someone else an owner first.', _blocking using errcode = '22023';
  end if;
  perform public.platform_audit(null, 'user.self_deleted', 'user', _user::text, jsonb_build_object('email', _email));
  delete from public.organizations where id in (
    select m.org_id from public.organization_members m
    where m.user_id = _user and not exists (select 1 from public.organization_members x where x.org_id = m.org_id and x.user_id <> _user));
  delete from public.organization_members where user_id = _user;
  delete from auth.users where id = _user;
end $$;

revoke execute on function public.account_export(uuid), public.account_delete(uuid) from public, anon, authenticated;
grant execute on function public.account_export(uuid), public.account_delete(uuid) to service_role;
