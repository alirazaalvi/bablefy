#!/usr/bin/env bash
# Checks everything a Cloudflare deploy needs before `bun run cf:deploy`.
#   scripts/preflight-deploy.sh            checks build-time env and Worker secrets (needs `wrangler login` or CLOUDFLARE_API_TOKEN)
set -uo pipefail
cd "$(dirname "$0")/.."
fail=0
bad() { echo "✗ $1"; fail=1; }
ok() { echo "✓ $1"; }

# Build-time values are inlined into the browser bundle.
set -a; [ -f .env ] && . ./.env; set +a
for v in VITE_SUPABASE_URL VITE_SUPABASE_PUBLISHABLE_KEY; do
  [ -n "${!v:-}" ] && ok "$v set for the build" || bad "$v is missing (build-time, from .env or CI)"
done

REQUIRED="SUPABASE_URL SUPABASE_PUBLISHABLE_KEY SUPABASE_SERVICE_ROLE_KEY APP_ENCRYPTION_KEY LOVABLE_CRON_SECRET"
OPTIONAL="PLATFORM_AI_API_KEY EMAIL_API_URL EMAIL_API_KEY EMAIL_FROM"
have=$(npx --yes wrangler secret list --config wrangler.json --format json 2>/dev/null | grep -o '"name": *"[A-Z_]*"' | sed 's/.*"\([A-Z_]*\)"$/\1/')
if [ -z "$have" ]; then
  bad "could not list Worker secrets (run \`wrangler login\`, and deploy once if the Worker does not exist yet)"
else
  for v in $REQUIRED; do echo "$have" | grep -qx "$v" && ok "secret $v" || bad "secret $v is not set (wrangler secret put $v)"; done
  for v in $OPTIONAL; do echo "$have" | grep -qx "$v" && ok "secret $v" || echo "· optional $v not set"; done
fi
[ $fail -eq 0 ] && echo "Ready to deploy." || { echo "Fix the items marked ✗ first."; exit 1; }
