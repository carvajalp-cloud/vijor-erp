#!/usr/bin/env bash
# Phase 13 — e2e of apps/web as Cloudflare runs it, without any ERP service or database:
#   1. OpenNext build with the fixture catalogue snapshot (skip with --no-build when .open-next is current)
#   2. e2e/support/mock-erp.mjs on 127.0.0.1:18790 (verifies the HMAC like ventas)
#   3. `opennextjs-cloudflare preview` (workerd, http://127.0.0.1:8787) with ENV_NAME=test, no Turnstile secret
#   4. Playwright (official container, host network) runs e2e/cloudflare.spec.ts [+ extra spec files given as args]
# Nothing is deployed; the preview and the mock are stopped at the end. Usage:
#   bash tools/e2e/run-web-cf.sh [--no-build] [extra-spec.ts …]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WEB="$ROOT/apps/web"
IMAGE="mcr.microsoft.com/playwright:v1.52.0-noble"
PORT=8787
MOCK_PORT=18790
SECRET="local-preview-secret-0123456789abcdef"
BUILD=1
SPECS=("e2e/cloudflare.spec.ts")
for a in "$@"; do
  case "$a" in
    --no-build) BUILD=0 ;;
    *) SPECS+=("$a") ;;
  esac
done
export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"
cd "$WEB"

if [ "$BUILD" = 1 ]; then
  echo "== build (fixture snapshot); MemAvailable $(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo) MB"
  NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=1200 \
  CATALOG_SNAPSHOT_FIXTURE=e2e/fixtures/catalog-snapshot.json NEXT_PUBLIC_SITE_URL=https://vijornetworks.com \
  NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA PORTAL_URL=https://portal.vijornetworks.com \
    nice -n 19 corepack pnpm run cf:build
fi
test -f .open-next/worker.js || { echo "no .open-next/worker.js: run without --no-build" >&2; exit 2; }

cleanup() {
  [ -n "${PREVIEW_PID:-}" ] && kill "$PREVIEW_PID" 2>/dev/null || true
  [ -n "${WWW_PID:-}" ] && kill "$WWW_PID" 2>/dev/null || true
  [ -n "${MOCK_PID:-}" ] && kill "$MOCK_PID" 2>/dev/null || true
  pkill -f "wrangler.*dev --port 878[78]" 2>/dev/null || true
  pkill -f "workerd serve" 2>/dev/null || true
  rm -f "$WEB/.dev.vars"
}
trap cleanup EXIT

echo "== mock ERP :$MOCK_PORT"
MOCK_ERP_PORT=$MOCK_PORT LEADS_HMAC_SECRET=$SECRET node e2e/support/mock-erp.mjs > /tmp/web-cf-mock.log 2>&1 &
MOCK_PID=$!

echo "== Worker preview :$PORT"
printf 'ENV_NAME=test\nLEADS_HMAC_SECRET=%s\nLEADS_ENDPOINT=http://127.0.0.1:%s/leads\n' "$SECRET" "$MOCK_PORT" > .dev.vars
chmod 600 .dev.vars
nice -n 10 corepack pnpm exec opennextjs-cloudflare preview --port "$PORT" --ip 127.0.0.1 > /tmp/web-cf-preview.log 2>&1 &
PREVIEW_PID=$!
for _ in $(seq 1 90); do curl -fsS -o /dev/null "http://127.0.0.1:$PORT/robots.txt" 2>/dev/null && break; sleep 2; done
curl -fsS -o /dev/null "http://127.0.0.1:$PORT/robots.txt" || { echo "preview did not start"; tail -40 /tmp/web-cf-preview.log; exit 3; }
# the local preview gives request.url the host of the first route; a second one acts as www.vijornetworks.com
WWW_PORT=$((PORT + 1))
nice -n 10 corepack pnpm exec opennextjs-cloudflare preview --port "$WWW_PORT" --ip 127.0.0.1 --local-upstream www.vijornetworks.com > /tmp/web-cf-preview-www.log 2>&1 &
WWW_PID=$!
for _ in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$WWW_PORT/" 2>/dev/null && break; sleep 2; done

echo "== Playwright ${SPECS[*]}"
docker run --rm --network host --ipc=host -v "$ROOT:$ROOT" -w "$WEB" -e CI=1 \
  -e E2E_BASE_URL="http://127.0.0.1:$PORT" -e MOCK_ERP_URL="http://127.0.0.1:$MOCK_PORT" -e E2E_WWW_URL="http://127.0.0.1:$WWW_PORT" "$IMAGE" \
  bash -lc "./node_modules/.bin/playwright test ${SPECS[*]} --reporter=list --workers=1 --output=/tmp/pw-results"
