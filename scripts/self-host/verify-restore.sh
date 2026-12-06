#!/usr/bin/env bash
# Disposable local acceptance rehearsal: never connects to or mutates an existing installation.
set -euo pipefail
: "${PG_BIN:?Set PG_BIN to the directory containing initdb and PostgreSQL client tools}"
root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/bablefy-restore-check.XXXXXX")
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')
restore_port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')
cleanup() {
  "$PG_BIN/pg_ctl" -D "$work/restore-data" -m immediate stop >/dev/null 2>&1 || true
  "$PG_BIN/pg_ctl" -D "$work/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT INT TERM
"$PG_BIN/initdb" -D "$work/data" -U postgres --auth=trust -E UTF8 >/dev/null
"$PG_BIN/pg_ctl" -D "$work/data" -o "-p $port -c listen_addresses=127.0.0.1 -c unix_socket_directories=$work" -w -l "$work/postgres.log" start >/dev/null
export PATH="$PG_BIN:$PATH"
base="postgres://postgres@127.0.0.1:$port"
createdb -h 127.0.0.1 -p "$port" -U postgres source
DATABASE_URL="$base/source" "$root/scripts/migrate.sh" > "$work/migrations.log"
psql "$base/source" -v ON_ERROR_STOP=1 -q <<'SQL'
insert into auth.users(id,email,email_confirmed_at) values
 ('11111111-1111-4111-8111-111111111111','restore-owner@example.test',now()),
 ('22222222-2222-4222-8222-222222222222','restore-other@example.test',now());
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
select set_config('request.jwt.claim.role','authenticated',false);
set role authenticated;
select public.create_organization('Restore Test','EU (Frankfurt)') as org \gset
select public.create_project(:'org','Restored project','','json','en-US',array['es']);
SQL
pg_dump -Fc "$base/source" > "$work/backup.dump"
# Rehearse a failed upgrade on synthetic data. The failing file must roll back completely.
mkdir -p "$work/upgrade/scripts"
cp "$root/scripts/migrate.sh" "$work/upgrade/scripts/migrate.sh"
cp -R "$root/drizzle" "$work/upgrade/drizzle"
cat > "$work/upgrade/drizzle/migrations/9999_recovery_rehearsal.sql" <<'SQL'
create table public.recovery_should_rollback(id integer);
select * from public.intentionally_missing_recovery_table;
SQL
if DATABASE_URL="$base/source" "$work/upgrade/scripts/migrate.sh" > "$work/expected-upgrade-failure.log" 2>&1; then
  echo 'The intentionally failing migration unexpectedly succeeded' >&2
  exit 1
fi
rollback=$(psql "$base/source" -v ON_ERROR_STOP=1 -qAt -c "select to_regclass('public.recovery_should_rollback') is null")
[ "$rollback" = t ] || { echo 'Failed migration did not roll back' >&2; exit 1; }
"$PG_BIN/initdb" -D "$work/restore-data" -U postgres --auth=trust -E UTF8 >/dev/null
"$PG_BIN/pg_ctl" -D "$work/restore-data" -o "-p $restore_port -c listen_addresses=127.0.0.1 -c unix_socket_directories=$work" -w -l "$work/restore-postgres.log" start >/dev/null
restore_base="postgres://postgres@127.0.0.1:$restore_port"
psql "$restore_base/postgres" -v ON_ERROR_STOP=1 -q -f "$root/scripts/self-host/prepare-restore-roles.sql"
createdb -h 127.0.0.1 -p "$restore_port" -U postgres restored
pg_restore --exit-on-error -d "$restore_base/restored" "$work/backup.dump"
count=$(psql "$restore_base/restored" -v ON_ERROR_STOP=1 -qAt -c "select count(*) from public.projects where name='Restored project'")
[ "$count" = 1 ] || { echo 'Restored project is missing' >&2; exit 1; }
visible=$(psql "$restore_base/restored" -v ON_ERROR_STOP=1 -qAt <<'SQL' | tail -1
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
select set_config('request.jwt.claim.role','authenticated',false);
set role authenticated;
select count(*) from public.projects where name='Restored project';
SQL
)
[ "$visible" = 0 ] || { echo 'Tenant isolation failed after restore' >&2; exit 1; }
echo 'Failed migration rolled back; clean restore preserved the project and tenant isolation.'
