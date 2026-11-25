-- Two ways an organization could give itself more than it should (security audit, 25 November 2026).

-- 1. Suspension is a platform decision. The columns joined the table after this guard was written, so an owner or
--    admin could clear them. Platform functions run as their owner and are not affected.
create or replace function public.guard_organization_update()
returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then
    if new.region is distinct from old.region then
      raise exception 'region cannot be changed after creation';
    end if;
    if new.plan is distinct from old.plan then
      raise exception 'plan can only be changed by the service role';
    end if;
    if new.suspended_at is distinct from old.suspended_at
       or new.suspended_reason is distinct from old.suspended_reason then
      raise exception 'suspension can only be changed by a platform administrator' using errcode = '42501';
    end if;
    if new.id <> old.id or new.created_by <> old.created_by then
      raise exception 'immutable column';
    end if;
  end if;
  new.name := btrim(new.name);
  return new;
end $$;

-- 2. Admins edit the permission matrix, but only an owner may change what admins themselves can do, and nobody may
--    hand out a permission they do not hold.
create or replace function public.guard_role_permission_update()
returns trigger language plpgsql as $$
begin
  if new.org_id <> old.org_id or new.role <> old.role or new.permission <> old.permission then
    raise exception 'only the allowed flag of a permission can change';
  end if;
  if old.role = 'owner' and new.allowed is distinct from old.allowed then
    raise exception 'owner permissions are immutable';
  end if;
  if current_user in ('authenticated', 'anon') and new.allowed is distinct from old.allowed
     and not public.has_org_role(old.org_id, auth.uid(), array['owner']::public.org_role[]) then
    if old.role = 'admin' then
      raise exception 'only an owner can change what admins may do' using errcode = '42501';
    end if;
    if new.allowed and not public.has_permission(old.org_id, auth.uid(), old.permission) then
      raise exception 'you cannot grant a permission you do not have' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
