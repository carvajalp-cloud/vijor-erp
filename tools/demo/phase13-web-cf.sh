#!/usr/bin/env bash
# Phase 13 guided demo — vijornetworks.com as Cloudflare Workers runs it, on this machine, deploying nothing.
#   bash tools/demo/phase13-web-cf.sh [--build]
# --build first runs the OpenNext build with the fixture catalogue snapshot (otherwise .open-next must exist,
# e.g. from tools/e2e/run-web-cf.sh). Starts a stand-in for api.vijornetworks.com/leads (verifies the HMAC like
# ventas) and the Worker preview (workerd), then walks through each phase-13 promise and stops both at the end.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WEB="$ROOT/apps/web"
PORT=8787
MOCK_PORT=18790
BASE="http://127.0.0.1:$PORT"
MOCK="http://127.0.0.1:$MOCK_PORT"
SECRET="demo-preview-secret-0123456789abcdef0"
export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"
cd "$WEB"

step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok() { printf '   \033[32mOK\033[0m %s\n' "$*"; }
fail() { printf '   \033[31mFALLA\033[0m %s\n' "$*"; FAILED=1; }
FAILED=0

if [ "${1:-}" = "--build" ]; then
  step "0. Build OpenNext con el snapshot de prueba (el real usa CATALOG_SNAPSHOT_URL)"
  NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=1200 \
  CATALOG_SNAPSHOT_FIXTURE=e2e/fixtures/catalog-snapshot.json NEXT_PUBLIC_SITE_URL=https://vijornetworks.com \
  NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA nice -n 19 corepack pnpm run cf:build
fi
test -f .open-next/worker.js || { echo "falta .open-next: corre con --build" >&2; exit 2; }

cleanup() {
  [ -n "${PREVIEW_PID:-}" ] && kill "$PREVIEW_PID" 2>/dev/null || true
  [ -n "${MOCK_PID:-}" ] && kill "$MOCK_PID" 2>/dev/null || true
  pkill -f "wrangler.*dev --port $PORT" 2>/dev/null || true
  pkill -f "workerd serve" 2>/dev/null || true
  rm -f "$WEB/.dev.vars"
}
trap cleanup EXIT

step "1. Arranco el ERP simulado (:$MOCK_PORT) y el Worker local (:$PORT)"
MOCK_ERP_PORT=$MOCK_PORT LEADS_HMAC_SECRET=$SECRET node e2e/support/mock-erp.mjs > /tmp/demo13-mock.log 2>&1 &
MOCK_PID=$!
printf 'ENV_NAME=test\nLEADS_HMAC_SECRET=%s\nLEADS_ENDPOINT=%s/leads\n' "$SECRET" "$MOCK" > .dev.vars
chmod 600 .dev.vars
nice -n 10 corepack pnpm exec opennextjs-cloudflare preview --port "$PORT" --ip 127.0.0.1 > /tmp/demo13-preview.log 2>&1 &
PREVIEW_PID=$!
for _ in $(seq 1 90); do curl -fsS -o /dev/null "$BASE/robots.txt" 2>/dev/null && break; sleep 2; done
curl -fsS -o /dev/null "$BASE/robots.txt" && ok "Worker arriba en $BASE" || { tail -30 /tmp/demo13-preview.log; exit 3; }

step "2. El catálogo viene del snapshot del build: precios en la página sin llamar a catalogo"
node -e 'const s=require("./src/generated/catalog-snapshot.json");console.log("   snapshot "+s.generatedAt+": "+s.plans.length+" planes, "+s.products.length+" productos, "+s.flags.length+" banderas")'
curl -fsS "$BASE/" | grep -qE 'B/\.|\$ ?[0-9]' && ok "la portada muestra precios" || fail "la portada no muestra precios"

step "3. /agenda ya no existe: 301 a /cotizar"
loc=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$BASE/agenda")
[[ "$loc" == 301*"/cotizar" ]] && ok "$loc" || fail "$loc"

step "4. Las páginas con token se mudaron al portal (301 páginas, 308 APIs; el token se conserva)"
for p in "/factura/abc?token=t1" "/cotizacion/abc?token=t1" "/cobro-automatico/abc?token=t1" "/agenda/abc?token=t1" "/firma/abc?token=t1"; do
  r=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$BASE$p")
  [[ "$r" == 301\ https://portal.vijornetworks.com$p ]] && ok "$p → $r" || fail "$p → $r"
done
r=$(curl -s -o /dev/null -X POST -w '%{http_code} %{redirect_url}' "$BASE/api/cotizaciones/abc?token=t1")
[[ "$r" == 308* ]] && ok "POST /api/cotizaciones/abc → $r" || fail "$r"

step "5. Formulario: el Worker valida y reenvía el lead firmado (HMAC) al ERP"
r=$(curl -s -w ' %{http_code}' -H 'content-type: application/json' -d '{"kind":"contacto","name":"Demo Fase 13","phone":"61124242","consent":true}' "$BASE/api/leads")
echo "   respuesta: $r"
[[ "$r" == *201 ]] && ok "lead aceptado" || fail "lead no aceptado"
curl -s "$MOCK/__leads" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const l=JSON.parse(d).at(-1);console.log("   el ERP recibió (firma verificada): "+l.lead.name+", entrega "+l.delivery+", turnstile "+JSON.stringify(l.turnstile))})'

step "6. Si el ERP no responde, el formulario ofrece WhatsApp"
curl -s -o /dev/null -H 'content-type: application/json' -d '{"mode":"down"}' "$MOCK/__mode"
r=$(curl -s -w ' %{http_code}' -H 'content-type: application/json' -d '{"kind":"contacto","name":"Demo caido","phone":"61124242","consent":true}' "$BASE/api/leads")
echo "   respuesta: $r"
[[ "$r" == *'"whatsapp"'*503 ]] && ok "503 con fallback whatsapp" || fail "sin fallback"
curl -s -o /dev/null -H 'content-type: application/json' -d '{"mode":"up"}' "$MOCK/__mode"

step "7. Cabeceras de seguridad (antes las ponía Caddy)"
h=$(curl -sI "$BASE/")
for k in content-security-policy strict-transport-security x-frame-options x-content-type-options referrer-policy permissions-policy; do
  grep -qi "^$k:" <<<"$h" && ok "$k" || fail "falta $k"
done

step "8. Reconstrucción automática: cuándo catalogo llama al deploy hook (lógica probada en services/catalogo)"
echo "   site-rebuild.ts: espera 2 min de calma tras el último cambio de catalogo, máximo uno cada 5 min,"
echo "   reintenta si falla y reconstruye solo cuando empieza o termina una promoción; nunca registra la URL."
echo "   corepack pnpm --filter @vijor/catalogo exec vitest run src/domain/site-rebuild.test.ts"

step "9. www → apex: 301 en worker.ts (cubierto en tools/e2e/run-web-cf.sh con una segunda vista previa)"
[ "$FAILED" = 0 ] && printf '\n\033[32mDemo completa: todo en verde. No se desplegó nada.\033[0m\n' || { printf '\n\033[31mDemo con fallas (arriba).\033[0m\n'; exit 1; }
