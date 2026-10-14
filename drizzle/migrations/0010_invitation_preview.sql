-- Supports TEAM-3: the accept-invite page shows who invited the visitor before they sign in.
-- Holding the emailed token is the credential, so the lookup is allowed for anonymous callers.
create or replace function public.preview_invitation(_token text)
returns table (email text, org_name text, role public.org_role, status text, expired boolean)
language sql stable security definer set search_path = public as $$
  select i.email, o.name, i.role, i.status::text, i.expires_at < now()
  from public.invitations i join public.organizations o on o.id = i.org_id
  where i.token_hash = public.hash_token(_token)
$$;
revoke execute on function public.preview_invitation(text) from public;
grant execute on function public.preview_invitation(text) to anon, authenticated;
