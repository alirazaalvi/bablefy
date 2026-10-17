#!/usr/bin/env bash
# Applies drizzle/migrations/*.sql to a Postgres/Supabase database, once each and in order.
#   DATABASE_URL=postgresql://... scripts/migrate.sh            apply pending migrations
#   DATABASE_URL=... BASELINE=0000_migration.sql scripts/migrate.sh   mark files as already applied (no SQL run)
# Runs drizzle/bootstrap/00_platform.sql first (auth/storage stand-ins, roles; idempotent) and 99_seed.sql last.
# Use the direct (non-pooled) connection string from Supabase: Project settings → Database.
set -euo pipefail
: "${DATABASE_URL:?Set DATABASE_URL to the database connection string}"
cd "$(dirname "$0")/.."
psql_() { psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -X -q "$@"; }

psql_ -f drizzle/bootstrap/00_platform.sql
# Search path must include the extensions schema for new sessions (pg_trgm operators).
psql_ -c "do \$\$ begin execute format('alter database %I set search_path = \"\$user\", public, extensions', current_database()); end \$\$"
psql_ -c "create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())" -c "alter table public.schema_migrations enable row level security"

for name in ${BASELINE:-}; do
  psql_ -c "insert into public.schema_migrations(name) values ('$name') on conflict do nothing"
  echo "baselined $name"
done

applied=0
for file in drizzle/migrations/*.sql; do
  name=$(basename "$file")
  done_already=$(psql_ -tA -c "select 1 from public.schema_migrations where name = '$name'")
  if [ -n "$done_already" ]; then echo "skip    $name"; continue; fi
  echo "apply   $name"
  # One transaction per file: a failure leaves the database as it was before this file.
  psql_ --single-transaction -c "set search_path = public, extensions" -f "$file" -c "insert into public.schema_migrations(name) values ('$name')"
  applied=$((applied + 1))
done
psql_ -f drizzle/bootstrap/99_seed.sql
echo "done: $applied applied"
