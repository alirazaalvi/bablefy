-- Low findings of the security audit of 25 November 2026 that live in the database.

-- An access token is only as good as the session that issued it: signing out, changing or resetting the password,
-- revoking sessions and disabling an account all end it at once, not when the token expires.
create or replace function auth.session_active(_session text, _user text)
returns boolean language sql stable security definer set search_path = auth, public as $$
  select exists (
    select 1 from auth.refresh_tokens where family_id::text = _session and user_id::text = _user and revoked_at is null
  )
$$;
create or replace function auth.require_session(_session text, _user text)
returns void language plpgsql stable security definer set search_path = auth, public as $$
begin
  if not auth.session_active(_session, _user) then
    raise exception 'JWT expired or missing' using errcode = '28000';
  end if;
end $$;
revoke execute on function auth.session_active(text, text), auth.require_session(text, text) from public, anon, authenticated;
grant execute on function auth.session_active(text, text), auth.require_session(text, text) to service_role;

-- A repository token belongs to the repository it was given for. Pointing the project somewhere else drops it, and
-- the name and path may not climb to other addresses on the provider's API.
create or replace function public.guard_repo_sync_config()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' or new.repo is distinct from old.repo then
    if new.repo !~ '^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)+$' or new.repo ~ '(^|/)\.{1,2}(/|$)' then
      raise exception 'Enter the repository as owner/name' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'INSERT' or new.path_pattern is distinct from old.path_pattern then
    if new.path_pattern ~ '^/' or new.path_pattern ~ '(^|/)\.{1,2}(/|$)' or new.path_pattern ~ '[?#\\]' then
      raise exception 'The file path must stay inside the repository' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'UPDATE' and (new.provider is distinct from old.provider or new.repo is distinct from old.repo)
     and new.token_ciphertext is not distinct from old.token_ciphertext then
    new.token_ciphertext := null;
    new.status := 'disconnected';
    new.last_error := null;
  end if;
  return new;
end $$;
drop trigger if exists guard_repo_sync_config on public.repo_sync_configs;
create trigger guard_repo_sync_config before insert or update on public.repo_sync_configs
  for each row execute function public.guard_repo_sync_config();
