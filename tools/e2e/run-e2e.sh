#!/usr/bin/env bash
# End-to-end tests + Lighthouse, run inside the official Playwright image so nothing is installed on
# the host (brief §8.6). Requires the dev stack and the services/apps listening on the host.
#   tools/e2e/run-e2e.sh            # apps/web Playwright e2e (forms, booking, quote → signature)
#   tools/e2e/run-e2e.sh erp        # apps/erp Playwright e2e (Keycloak login, lead, quote, tickets)
#   tools/e2e/run-e2e.sh tecnico    # apps/tecnico Playwright e2e (PWA: offline check-in, equipment, installability)
#   tools/e2e/run-e2e.sh portal     # apps/portal Playwright e2e (customer portal: tickets, invoices, M365, bitácora, reports)
#   tools/e2e/run-e2e.sh lighthouse # Lighthouse mobile on /, /internet, /soporte-ti → docs/reports/
# With integraciones stopped, `E2E_INTEGRACIONES_DOWN=1 tools/e2e/run-e2e.sh erp` runs only the @integraciones-down
# spec (Phase 8: the monitoring service was retired; Vijor NetOps is reached only through integraciones, 3014).
# The e2e, erp and tecnico suites run only while notificaciones sends nothing for real (CONTRACT N30): their numbers
# (6112-4242, 6112-0000, …) are valid Panamá mobiles, so the script stops with exit 2 unless GET /api/v1/status
# reports whatsappMode and emailMode "simulated".
# Phase 4: the web and erp suites also create billing fixtures (POST facturacion /dev/fixtures/billing), so they run
# only while facturacion charges and invoices nothing for real: GET :3016/api/v1/status must report paymentsMode and
# pacMode "simulated" (exit 2 otherwise).
# Phase 5: the portal suite creates customer fixtures (clientes /dev/fixtures/portal with a simulated Microsoft 365,
# facturacion /dev/fixtures/billing, reportes /dev/reports/run), so it also needs clientes GET :3012/api/v1/status
# with graphMode "simulated" (no real Microsoft 365 directory is ever touched) and reportes ready (exit 2 otherwise).
# Phase 6: every suite gets CONTABILIDAD_URL and MERCADEO_URL (erp contabilidad/mercadeo specs, portal preferencias
# spec); the portal suite also needs mercadeo ready (GET :3018/health/ready; its /dev/fixtures/contact-point gives the
# preferences token), exit 2 otherwise. The erp suite (contabilidad.spec.ts, mercadeo.spec.ts) needs contabilidad
# (GET :3017/health/ready) and mercadeo (GET :3018/health/ready) ready, exit 2 otherwise (not checked for the
# @integraciones-down run). E2E_CONTADOR_USER (default contador@vijor.test) is passed through for contabilidad.spec.ts.
# mercadeo never sends anything itself (notificaciones does, simulated).
# Phase 7:
#   tools/e2e/run-e2e.sh portal-mfa # apps/portal e2e/mfa.spec.ts only (E2E_PORTAL_MFA=1), against a portal restarted
#                                   # with PORTAL_MFA_ENFORCED=true; needs E2E_MFA_USER / E2E_MFA_PASSWORD (a throwaway
#                                   # customer user without OTP: tools/e2e/portal-mfa-user.sh create|delete). Same guards
#                                   # as `portal` (keep web 3100 running for both portal runs). Exit 2 unless the
#                                   # portal /login page shows the MFA notice (proof that the flag is on).
#   tools/e2e/run-e2e.sh edge-csp   # tools/e2e/edge-csp.spec.ts against the rehearsal edge (https://127.0.0.1:18443,
#                                   # host rehearsal.vijor.test mapped by --host-resolver-rules, self-signed internal CA
#                                   # accepted): zero CSP violations on /, /internet, /soporte-ti. Exit 2 unless the
#                                   # rehearsal edge answers (infra/compose/rehearsal.sh up first).
# Phase 8: every suite gets INTEGRACIONES_URL (3014). The erp suite (integraciones.spec.ts uses the dev NetOps
# simulator) needs integraciones /health/ready and GET /api/v1/status with mode "simulated", exit 2 otherwise; the
# @integraciones-down run (E2E_INTEGRACIONES_DOWN=1) instead needs integraciones NOT answering.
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

require_billing_simulated() {
  local url="${FACTURACION_URL:-http://localhost:3016}/api/v1/status" body mode
  if ! body="$(curl -fsS --max-time 10 "$url" 2>/dev/null)"; then
    echo "e2e detenido: no se pudo leer $url; las pruebas de facturación corren solo con facturacion en modo simulado" >&2
    exit 2
  fi
  for mode in paymentsMode pacMode; do
    if ! grep -Eq "\"$mode\"[[:space:]]*:[[:space:]]*\"simulated\"" <<<"$body"; then
      echo "e2e detenido: facturacion no está en modo simulado ($mode no es simulated); las pruebas no deben cobrar ni" \
        "emitir facturas electrónicas de verdad" >&2
      exit 2
    fi
  done
  echo "facturacion en modo simulado (pagos y PAC): las pruebas no cobran ni emiten nada real"
}

require_graph_simulated() {
  local url="${CLIENTES_URL:-http://localhost:3012}/api/v1/status" body
  if ! body="$(curl -fsS --max-time 10 "$url" 2>/dev/null)"; then
    echo "e2e detenido: no se pudo leer $url; las pruebas del portal corren solo con Microsoft 365 simulado en clientes" >&2
    exit 2
  fi
  if ! grep -Eq '"graphMode"[[:space:]]*:[[:space:]]*"simulated"' <<<"$body"; then
    echo "e2e detenido: clientes no tiene Microsoft 365 simulado (graphMode no es simulated); las pruebas crean y" \
      "bloquean usuarios y no deben tocar un Microsoft 365 real" >&2
    exit 2
  fi
  local rep="${REPORTES_URL:-http://localhost:3019}/health/ready"
  if ! curl -fsS --max-time 10 -o /dev/null "$rep" 2>/dev/null; then
    echo "e2e detenido: reportes no responde en $rep" >&2
    exit 2
  fi
  echo "clientes con Microsoft 365 simulado y reportes listo: las pruebas del portal no tocan nada real"
}

require_mercadeo_ready() {
  local url="${MERCADEO_URL:-http://localhost:3018}/health/ready"
  if ! curl -fsS --max-time 10 -o /dev/null "$url" 2>/dev/null; then
    echo "e2e detenido: mercadeo no responde en $url; la página /preferencias/<token> del portal usa su fixture" \
      "/dev/fixtures/contact-point y sus rutas públicas" >&2
    exit 2
  fi
  echo "mercadeo listo: la página de preferencias del portal tiene con quién hablar"
}

require_integraciones() {
  local base="${INTEGRACIONES_URL:-http://localhost:3014}" body
  if [ -n "${E2E_INTEGRACIONES_DOWN:-}" ]; then
    if curl -fsS --max-time 5 -o /dev/null "$base/health/ready" 2>/dev/null; then
      echo "e2e detenido: E2E_INTEGRACIONES_DOWN=1 pero integraciones responde en $base; detenlo antes (killport 3014)" >&2
      exit 2
    fi
    echo "integraciones detenido: corren solo las pruebas @integraciones-down"
    return 0
  fi
  if ! curl -fsS --max-time 10 -o /dev/null "$base/health/ready" 2>/dev/null; then
    echo "e2e detenido: integraciones no responde en $base/health/ready; las páginas de Integraciones y los candados" \
      "de las promesas lo necesitan" >&2
    exit 2
  fi
  if ! body="$(curl -fsS --max-time 10 "$base/api/v1/status" 2>/dev/null)" \
      || ! grep -Eq '"mode"[[:space:]]*:[[:space:]]*"simulated"' <<<"$body"; then
    echo "e2e detenido: integraciones no está en modo simulado (NETOPS_MODE); las pruebas usan el simulador de" \
      "Vijor NetOps y no deben enviar nada a un NetOps real" >&2
    exit 2
  fi
  echo "integraciones listo y simulado: nada sale hacia Vijor NetOps"
}

require_conta_merc_ready() {
  [ -n "${E2E_INTEGRACIONES_DOWN:-}" ] && return 0
  local url
  for url in "${CONTABILIDAD_URL:-http://localhost:3017}/health/ready" "${MERCADEO_URL:-http://localhost:3018}/health/ready"; do
    if ! curl -fsS --max-time 10 -o /dev/null "$url" 2>/dev/null; then
      echo "e2e detenido: no responde $url; las páginas de Contabilidad y Mercadeo del ERP lo necesitan" >&2
      exit 2
    fi
  done
  echo "contabilidad y mercadeo listos: las páginas de Contabilidad y Mercadeo del ERP tienen con quién hablar"
}

# Docker Desktop (WSL integration): `--network host` is Docker Desktop's VM, not this distro, so the container gets its
# own network and tools/e2e/loopback-bridge.mjs maps localhost:<port> to host.docker.internal (→ Windows → distro).
# A native Docker engine inside the distro keeps `--network host` as before.
E2E_BRIDGE_PORTS="3010 3011 3012 3013 3014 3015 3016 3017 3018 3019 3100 3101 3102 3103 8080 3900 3005"
pw_net_args() {
  if docker info -f '{{.OperatingSystem}}' 2>/dev/null | grep -q 'Docker Desktop'; then
    printf '%s\n' --add-host=host.docker.internal:host-gateway -e "E2E_BRIDGE_PORTS=$E2E_BRIDGE_PORTS"
  else
    printf '%s\n' --network host
  fi
}
PW_PRE='if [ -n "${E2E_BRIDGE_PORTS:-}" ]; then node '"$ROOT"'/tools/e2e/loopback-bridge.mjs & sleep 1; fi; '

run_pw() {
  local app="$1" base="$2" net
  mapfile -t net < <(pw_net_args)
  docker run --rm "${net[@]}" --ipc=host -v "$ROOT:$ROOT" -w "$ROOT/apps/$app" -e E2E_BASE_URL="$base" -e CI=1 \
    -e VENTAS_URL="${VENTAS_URL:-http://localhost:3011}" -e NOTIFICACIONES_URL="${NOTIFICACIONES_URL:-http://localhost:3015}" \
    -e MESA_URL="${MESA_URL:-http://localhost:3013}" -e CLIENTES_URL="${CLIENTES_URL:-http://localhost:3012}" \
    -e INTEGRACIONES_URL="${INTEGRACIONES_URL:-http://localhost:3014}" \
    -e FACTURACION_URL="${FACTURACION_URL:-http://localhost:3016}" -e E2E_INTEGRACIONES_DOWN="${E2E_INTEGRACIONES_DOWN:-}" \
    -e REPORTES_URL="${REPORTES_URL:-http://localhost:3019}" \
    -e CONTABILIDAD_URL="${CONTABILIDAD_URL:-http://localhost:3017}" -e MERCADEO_URL="${MERCADEO_URL:-http://localhost:3018}" \
    -e E2E_USER -e E2E_DESK_USER -e E2E_ADMIN_USER -e E2E_CONTADOR_USER -e E2E_PASSWORD \
    -e E2E_PORTAL_MFA="${E2E_PORTAL_MFA:-}" -e E2E_MFA_USER -e E2E_MFA_PASSWORD -e PW_ARGS="${PW_ARGS:-}" "$IMAGE" \
    bash -lc "$PW_PRE"'corepack enable >/dev/null 2>&1; corepack pnpm exec playwright test $PW_ARGS'
}

require_portal_mfa_on() {
  local url="${E2E_BASE_URL:-http://localhost:3102}/login" body
  if ! body="$(curl -fsS --max-time 15 "$url" 2>/dev/null)"; then
    echo "e2e detenido: no se pudo leer $url (el portal debe estar corriendo con PORTAL_MFA_ENFORCED=true)" >&2
    exit 2
  fi
  if ! grep -q 'verificación en dos pasos' <<<"$body"; then
    echo "e2e detenido: el portal no muestra el aviso de verificación en dos pasos en /login; reinícialo con" \
      "PORTAL_MFA_ENFORCED=true antes de esta suite" >&2
    exit 2
  fi
  if [ -z "${E2E_MFA_USER:-}" ] || [ -z "${E2E_MFA_PASSWORD:-}" ]; then
    echo "e2e detenido: faltan E2E_MFA_USER y E2E_MFA_PASSWORD (usuario cliente desechable sin OTP)" >&2
    exit 2
  fi
  echo "portal con verificación en dos pasos activa: corre e2e/mfa.spec.ts"
}

run_edge_csp() {
  local port="${EDGE_HTTPS_PORT:-18443}"
  if ! curl -ksS --max-time 10 -o /dev/null --resolve "rehearsal.vijor.test:$port:127.0.0.1" \
      "https://rehearsal.vijor.test:$port/robots.txt" 2>/dev/null; then
    echo "e2e detenido: el borde del ensayo no responde en https://127.0.0.1:$port (infra/compose/rehearsal.sh up)" >&2
    exit 2
  fi
  # The spec lives outside every app: it is copied into a scratch directory whose node_modules points at apps/web's,
  # so @playwright/test resolves to the same installed copy that runs it; nothing is written inside the repository.
  docker run --rm --network host --ipc=host -v "$ROOT:$ROOT:ro" -w /tmp -e CI=1 -e EDGE_HTTPS_PORT="$port" "$IMAGE" \
    bash -lc "set -e; mkdir -p /tmp/edge-csp && cp '$ROOT/tools/e2e/edge-csp.spec.ts' /tmp/edge-csp/ \
      && ln -s '$ROOT/apps/web/node_modules' /tmp/edge-csp/node_modules && cd /tmp/edge-csp \
      && ./node_modules/.bin/playwright test edge-csp.spec.ts --reporter=list --workers=1 --output=/tmp/edge-csp/results"
}

case "$MODE" in
  e2e) require_simulated; require_billing_simulated; run_pw web "${E2E_BASE_URL:-http://localhost:3100}" ;;
  erp) require_simulated; require_billing_simulated; require_integraciones; require_conta_merc_ready; run_pw erp "${E2E_BASE_URL:-http://localhost:3101}" ;;
  tecnico) require_simulated; run_pw tecnico "${E2E_BASE_URL:-http://localhost:3103}" ;;
  portal) require_simulated; require_billing_simulated; require_graph_simulated; require_mercadeo_ready; run_pw portal "${E2E_BASE_URL:-http://localhost:3102}" ;;
  portal-mfa)
    # same guards as `portal`, plus the MFA notice; the user comes from tools/e2e/portal-mfa-user.sh create
    require_simulated; require_billing_simulated; require_graph_simulated; require_mercadeo_ready; require_portal_mfa_on
    E2E_PORTAL_MFA=1 PW_ARGS="e2e/mfa.spec.ts" run_pw portal "${E2E_BASE_URL:-http://localhost:3102}" ;;
  edge-csp) run_edge_csp ;;
  lighthouse)
    mkdir -p "$ROOT/docs/reports"
    docker run --rm --network host -v "$ROOT:$ROOT" -w "$ROOT" "$IMAGE" bash -lc '
      set -e
      export CHROME_PATH=$(ls -d /ms-playwright/chromium-*/chrome-linux/chrome | head -1)
      # Phase-6 gate finding: npx downloads and unpacks lighthouse@12 in every fresh container, and that CPU burst
      # landed on the first page measured (/ scored 67–88 while /internet and /soporte-ti, measured later, scored 89–97).
      # Fetch it first, then let the host settle (1-min load < 1.0, at most 120 s) before measuring. Throttling,
      # form factor and the score threshold are untouched.
      npx --yes lighthouse@12 --version >/dev/null
      for i in $(seq 1 24); do awk "{exit !(\$1 < 1.0)}" /proc/loadavg && break; sleep 5; done
      echo "lighthouse: load before measuring $(cut -d" " -f1-3 /proc/loadavg)"
      for page in / /internet /soporte-ti; do
        name=$(echo "$page" | sed "s#^/##; s#/#-#g"); [ -z "$name" ] && name=inicio
        npx --yes lighthouse@12 "http://localhost:3100$page" --quiet --form-factor=mobile --screenEmulation.mobile \
          --only-categories=performance,accessibility,best-practices,seo \
          --chrome-flags="--headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage" \
          --output=json --output=html --output-path="docs/reports/lighthouse-$name"
        node -e "const r=require(\"./docs/reports/lighthouse-$name.report.json\");const c=r.categories;console.log(\"$page\", Object.fromEntries(Object.entries(c).map(([k,v])=>[k,Math.round(v.score*100)])))"
      done'
    ;;
  *) echo "usage: $0 [e2e|erp|tecnico|portal|portal-mfa|edge-csp|lighthouse]" >&2; exit 64 ;;
esac
