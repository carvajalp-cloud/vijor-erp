#!/usr/bin/env bash
# Phase 13 — e2e of the document pages moved to apps/portal, without the ERP: builds the portal (unless --no-build),
# starts e2e/support/mock-docs.mjs (ventas + facturacion stand-in) and `next start` on 127.0.0.1:13102, then runs
# e2e/documentos-publicos.spec.ts in the official Playwright container. Nothing is deployed; everything is stopped.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
APP="$ROOT/apps/portal"
IMAGE="mcr.microsoft.com/playwright:v1.52.0-noble"
PORT=13102
MOCK_PORT=18791
export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"
cd "$APP"
if [ "${1:-}" != "--no-build" ]; then
  echo "== build; MemAvailable $(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo) MB"
  NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=1200 nice -n 19 corepack pnpm run build
fi
cleanup() {
  [ -n "${APP_PID:-}" ] && kill "$APP_PID" 2>/dev/null || true
  [ -n "${MOCK_PID:-}" ] && kill "$MOCK_PID" 2>/dev/null || true
}
trap cleanup EXIT
MOCK_DOCS_PORT=$MOCK_PORT node e2e/support/mock-docs.mjs > /tmp/portal-docs-mock.log 2>&1 &
MOCK_PID=$!
AUTH_SECRET=e2e-only-not-a-secret-0123456789abcdef AUTH_URL="http://127.0.0.1:$PORT" AUTH_TRUST_HOST=true \
AUTH_KEYCLOAK_ISSUER=http://127.0.0.1:1/realms/vijor AUTH_KEYCLOAK_ID=portal \
VENTAS_URL="http://127.0.0.1:$MOCK_PORT" FACTURACION_URL="http://127.0.0.1:$MOCK_PORT" \
TURNSTILE_SITE_KEY=1x00000000000000000000AA PUBLIC_SITE_URL=https://vijornetworks.com \
  nice -n 10 corepack pnpm exec next start -p "$PORT" -H 127.0.0.1 > /tmp/portal-docs-app.log 2>&1 &
APP_PID=$!
for _ in $(seq 1 60); do curl -fsS -o /dev/null "http://127.0.0.1:$PORT/login" 2>/dev/null && break; sleep 2; done
docker run --rm --network host --ipc=host -v "$ROOT:$ROOT" -w "$APP" -e CI=1 -e E2E_BASE_URL="http://127.0.0.1:$PORT" "$IMAGE" \
  bash -lc "./node_modules/.bin/playwright test e2e/documentos-publicos.spec.ts --reporter=list --workers=1 --output=/tmp/pw-results"
