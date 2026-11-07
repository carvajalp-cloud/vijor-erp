#!/usr/bin/env bash
# End-to-end tests + Lighthouse, run inside the official Playwright image so nothing is installed on
# the host (brief §8.6). Requires the dev stack and the services/apps listening on the host.
#   tools/e2e/run-e2e.sh            # apps/web Playwright e2e (forms, booking, quote → signature)
#   tools/e2e/run-e2e.sh erp        # apps/erp Playwright e2e (Keycloak login, lead, quote)
#   tools/e2e/run-e2e.sh lighthouse # Lighthouse mobile on /, /internet, /soporte-ti → docs/reports/
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IMAGE="mcr.microsoft.com/playwright:v1.52.0-noble"
MODE="${1:-e2e}"

run_pw() {
  local app="$1" base="$2"
  docker run --rm --network host --ipc=host -v "$ROOT:$ROOT" -w "$ROOT/apps/$app" -e E2E_BASE_URL="$base" -e CI=1 \
    -e VENTAS_URL="${VENTAS_URL:-http://localhost:3011}" -e NOTIFICACIONES_URL="${NOTIFICACIONES_URL:-http://localhost:3015}" "$IMAGE" \
    bash -lc 'corepack enable >/dev/null 2>&1; corepack pnpm exec playwright test'
}

case "$MODE" in
  e2e) run_pw web "${E2E_BASE_URL:-http://localhost:3100}" ;;
  erp) run_pw erp "${E2E_BASE_URL:-http://localhost:3101}" ;;
  lighthouse)
    mkdir -p "$ROOT/docs/reports"
    docker run --rm --network host -v "$ROOT:$ROOT" -w "$ROOT" "$IMAGE" bash -lc '
      set -e
      export CHROME_PATH=$(ls -d /ms-playwright/chromium-*/chrome-linux/chrome | head -1)
      for page in / /internet /soporte-ti; do
        name=$(echo "$page" | sed "s#^/##; s#/#-#g"); [ -z "$name" ] && name=inicio
        npx --yes lighthouse@12 "http://localhost:3100$page" --quiet --form-factor=mobile --screenEmulation.mobile \
          --only-categories=performance,accessibility,best-practices,seo \
          --chrome-flags="--headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage" \
          --output=json --output=html --output-path="docs/reports/lighthouse-$name"
        node -e "const r=require(\"./docs/reports/lighthouse-$name.report.json\");const c=r.categories;console.log(\"$page\", Object.fromEntries(Object.entries(c).map(([k,v])=>[k,Math.round(v.score*100)])))"
      done'
    ;;
  *) echo "usage: $0 [e2e|erp|lighthouse]" >&2; exit 64 ;;
esac
