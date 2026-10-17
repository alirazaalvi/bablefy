#!/usr/bin/env bash
# Regenerates src/integrations/supabase/types.ts from the migrations using a throwaway local Postgres
# (no Docker/Podman needed for the database; the Supabase CLI's type generator may need a container runtime).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PG_BIN:-/opt/homebrew/opt/postgresql@14/bin}"
DIR="$(mktemp -d)"
PORT="${PGPORT:-54329}"
cleanup() { "$PGBIN/pg_ctl" -D "$DIR" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap cleanup EXIT
"$PGBIN/initdb" -D "$DIR" -U postgres --auth=trust -E UTF8 >/dev/null
"$PGBIN/pg_ctl" -D "$DIR" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=$DIR" -w -l "$DIR/log" start >/dev/null
URL="postgres://postgres@127.0.0.1:$PORT/postgres?sslmode=disable"
psql "$URL" -q -v ON_ERROR_STOP=1 -f "$ROOT/drizzle/bootstrap/00_platform.sql"
for f in "$ROOT"/drizzle/migrations/*.sql; do psql "$URL" -q -v ON_ERROR_STOP=1 -f "$f"; done
cd "$ROOT"
bunx supabase gen types typescript --db-url "$URL" --schema public > "$ROOT/src/integrations/supabase/types.ts.new"
python3 - "$ROOT/src/integrations/supabase/types.ts.new" <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
s = s.replace("export type Database = {", 'export type Database = {\n  // Allows to automatically instantiate createClient with right options\n  __InternalSupabase: { PostgrestVersion: "14.18" }', 1)
open(p, "w").write(s)
PY
mv "$ROOT/src/integrations/supabase/types.ts.new" "$ROOT/src/integrations/supabase/types.ts"
bunx prettier --write "$ROOT/src/integrations/supabase/types.ts" >/dev/null
