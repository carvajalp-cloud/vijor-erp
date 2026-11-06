#!/usr/bin/env bash
# End-to-end tests + Lighthouse for apps/web, run inside the official Playwright image so
# nothing is installed on the host (brief §8.6). Requires: dev stack up, catalogo (3010),
# ventas (3011), mesa (3013) and the site (3100, production build) listening on the host.
#   tools/e2e/run-e2e.sh            # Playwright e2e
#   tools/e2e/run-e2e.sh lighthouse # Lighthouse mobile on /, /internet, /soporte-ti → docs/reports/
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IMAGE="mcr.microsoft.com/playwright:v1.52.0-noble"
MODE="${1:-e2e}"

if [ "$MODE" = "e2e" ]; then
  docker run --rm --network host --ipc=host -v "$ROOT:$ROOT" -w "$ROOT/apps/web" -e E2E_BASE_URL="${E2E_BASE_URL:-http://localhost:3100}" -e CI=1 "$IMAGE" \
    bash -lc 'corepack enable >/dev/null 2>&1; corepack pnpm exec playwright test'
elif [ "$MODE" = "lighthouse" ]; then
  mkdir -p "$ROOT/docs/reports"
  docker run --rm --network host -v "$ROOT:$ROOT" -w "$ROOT" "$IMAGE" bash -lc '
    set -e
    export CHROME_PATH=$(ls -d /ms-playwright/chromium-*/chrome-linux/chrome | head -1)
    for page in / /internet /soporte-ti; do
      name=$(echo "$page" | sed "s#^/##; s#/#-#g"); [ -z "$name" ] && name=inicio
      npx --yes lighthouse@12 "http://localhost:3100$page" --quiet --form-factor=mobile --screenEmulation.mobile \
        --only-categories=performance,accessibility,best-practices,seo \
        --chrome-flags="--headless=new --no-sandbox --disable-gpu" \
        --output=json --output=html --output-path="docs/reports/lighthouse-$name"
      node -e "const r=require(\"./docs/reports/lighthouse-$name.report.json\");const c=r.categories;console.log(\"$page\", Object.fromEntries(Object.entries(c).map(([k,v])=>[k,Math.round(v.score*100)])))"
    done'
else
  echo "usage: $0 [e2e|lighthouse]" >&2
  exit 64
fi
