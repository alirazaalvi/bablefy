#!/usr/bin/env bash
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL is required}"
projects=${BABLEFY_SELF_HOST_PROJECT_LIMIT:-3}
members=${BABLEFY_SELF_HOST_MEMBER_LIMIT:-10}
credits=${BABLEFY_SELF_HOST_AI_CREDIT_LIMIT:-10000}
validate_limit() {
  local name=$1 value=$2
  if [[ "$value" != unlimited ]] && { [[ ! "$value" =~ ^[0-9]{1,10}$ ]] || [ "$value" -gt 2147483647 ]; }; then
    printf '%s must be a non-negative integer or unlimited\n' "$name" >&2
    exit 1
  fi
}
validate_limit BABLEFY_SELF_HOST_PROJECT_LIMIT "$projects"
validate_limit BABLEFY_SELF_HOST_MEMBER_LIMIT "$members"
validate_limit BABLEFY_SELF_HOST_AI_CREDIT_LIMIT "$credits"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -X -q -v projects="$projects" -v members="$members" -v credits="$credits" <<'SQL'
update public.installation_entitlement_policy
set mode = 'self-hosted',
    projects = nullif(:'projects', 'unlimited')::integer,
    members = nullif(:'members', 'unlimited')::integer,
    mt_credits = nullif(:'credits', 'unlimited')::integer
where singleton;
do $$ begin
  if not exists (select 1 from public.installation_entitlement_policy where singleton and mode = 'self-hosted') then
    raise exception 'Installation entitlement policy is missing';
  end if;
end $$;
SQL
