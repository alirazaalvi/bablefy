#!/usr/bin/env bash
# Grants or revokes platform (super) administrator access for an existing account.
#   DATABASE_URL=postgresql://... scripts/make-super-admin.sh person@company.com          grant
#   DATABASE_URL=postgresql://... scripts/make-super-admin.sh person@company.com --revoke revoke
# The person must have signed up first. Access is checked in the database on every admin request, so a revoke is immediate.
set -euo pipefail
: "${DATABASE_URL:?Set DATABASE_URL to the database connection string}"
EMAIL="${1:?Usage: make-super-admin.sh <email> [--revoke]}"
case "$EMAIL" in *"'"*) echo "Invalid email" >&2; exit 1;; esac
if [ "${2:-}" = "--revoke" ]; then
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -X -q -c "delete from public.platform_admins where user_id = (select id from auth.users where lower(email) = lower('$EMAIL'))"
  echo "Revoked platform admin access for $EMAIL"
else
  n=$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -X -tA -c "with u as (select id from auth.users where lower(email) = lower('$EMAIL')), i as (insert into public.platform_admins(user_id) select id from u on conflict do nothing returning 1) select count(*) from u")
  [ "$n" = "1" ] || { echo "No account found for $EMAIL. They need to sign up first." >&2; exit 1; }
  echo "Granted platform admin access to $EMAIL (they may need to sign in again to see the admin link)"
fi
