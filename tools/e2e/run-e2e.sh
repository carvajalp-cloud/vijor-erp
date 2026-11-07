#!/usr/bin/env bash
# End-to-end tests + Lighthouse, run inside the official Playwright image so nothing is installed on
# the host (brief §8.6). Requires the dev stack and the services/apps listening on the host.
#   tools/e2e/run-e2e.sh            # apps/web Playwright e2e (forms, booking, quote → signature)
#   tools/e2e/run-e2e.sh erp        # apps/erp Playwright e2e (Keycloak login, lead, quote, tickets)
#   tools/e2e/run-e2e.sh tecnico    # apps/tecnico Playwright e2e (PWA: offline check-in, equipment, installability)
#   tools/e2e/run-e2e.sh lighthouse # Lighthouse mobile on /, /internet, /soporte-ti → docs/reports/
# With monitoreo stopped, `E2E_MONITOREO_DOWN=1 tools/e2e/run-e2e.sh erp` runs only the @monitoreo-down spec.
# The e2e, erp and tecnico suites run only while notificaciones sends nothing for real (CONTRACT N30): their numbers
# (6112-4242, 6112-0000, …) are valid Panamá mobiles, so the script stops with exit 2 unless GET /api/v1/status
# reports whatsappMode and emailMode "simulated".
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IMAGE="mcr.microsoft.com/playwright:v1.52.0-noble"
MODE="${1:-e2e}"

require_simulated() {
  local url="${NOTIFICACIONES_URL:-http://localhost:3015}/api/v1/status" body mode
  if ! body="$(curl -fsS --max-time 10 "$url" 2>/dev/null)"; then
    echo "e2e detenido: no se pudo leer $url; las pruebas corren solo con notificaciones en modo simulado (N30)" >&2
    exit 2
  fi
  for mode in whatsappMode emailMode; do
    if ! grep -Eq "\"$mode\"[[:space:]]*:[[:space:]]*\"simulated\"" <<<"$body"; then
      echo "e2e detenido: notificaciones no está en modo simulado ($mode no es simulated); las pruebas usan números de" \
        "celulares válidos de Panamá y no deben salir a WhatsApp ni al correo de verdad (N30)" >&2
      exit 2
    fi
  done
  echo "notificaciones en modo simulado (WhatsApp y correo): las pruebas no envían nada real"
}

run_pw() {
  local app="$1" base="$2"
  docker run --rm --network host --ipc=host -v "$ROOT:$ROOT" -w "$ROOT/apps/$app" -e E2E_BASE_URL="$base" -e CI=1 \
    -e VENTAS_URL="${VENTAS_URL:-http://localhost:3011}" -e NOTIFICACIONES_URL="${NOTIFICACIONES_URL:-http://localhost:3015}" \
    -e MESA_URL="${MESA_URL:-http://localhost:3013}" -e CLIENTES_URL="${CLIENTES_URL:-http://localhost:3012}" \
    -e MONITOREO_URL="${MONITOREO_URL:-http://localhost:3014}" -e E2E_MONITOREO_DOWN="${E2E_MONITOREO_DOWN:-}" "$IMAGE" \
    bash -lc 'corepack enable >/dev/null 2>&1; corepack pnpm exec playwright test'
}

case "$MODE" in
  e2e) require_simulated; run_pw web "${E2E_BASE_URL:-http://localhost:3100}" ;;
  erp) require_simulated; run_pw erp "${E2E_BASE_URL:-http://localhost:3101}" ;;
  tecnico) require_simulated; run_pw tecnico "${E2E_BASE_URL:-http://localhost:3103}" ;;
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
  *) echo "usage: $0 [e2e|erp|tecnico|lighthouse]" >&2; exit 64 ;;
esac
