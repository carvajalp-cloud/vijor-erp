#!/usr/bin/env bash
# Phase 8 integration gate B (WORKPACKAGES "Integration gate", critique M1/M3) — needs Docker (exit 4 WAIT_DOCKER
# otherwise). Draft of the tooling lane; the orchestrator runs it after every lane reported green and gate A passed:
#   nohup setsid flock -o -w 3600 /tmp/vijor-build.lock bash tools/e2e/gates/run-p8-gate-b.sh \
#     > /home/pablo/vijor-erp/.runs/run-p8-gate-b-<n>.log 2>&1 < /dev/null &
# The retirement stops at COPY_TO_ONEDRIVE: this script prints the directory and exits 6; the orchestrator copies the
# files to OneDrive Proyectos\vijor-erp\retiro-monitoreo-<stamp>\ and re-runs with RETIRE_COPIED=1.
# Never `docker compose down -v`, never the obs/edge profiles, never prints a secret (.env values stay in files).
# Ends with "RESULT fail=<0|1> docker=1".
set -uo pipefail
. ~/.nvm/nvm.sh >/dev/null
cd ~/vijor-erp || exit 2
ROOT="$PWD"
DOCKER=0; command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 && DOCKER=1
step() { echo; echo "=== $* ==="; }
fail=0; run() { step "$*"; "$@" || { echo "FAILED: $*"; fail=1; }; }
mkdir -p -m 700 .runs
if [ "$DOCKER" != 1 ]; then
  echo "WAIT_DOCKER: gate B needs Docker inside the distro (the owner restarts Docker Desktop); nothing was run"
  echo; echo "RESULT fail=0 docker=0"; exit 4
fi
mem() { awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo; }
UPTIME0=$(cut -d. -f1 /proc/uptime)

# ── services ─────────────────────────────────────────────────────────────────────────────────────────────────────
declare -A PORT=([catalogo]=3010 [ventas]=3011 [clientes]=3012 [mesa]=3013 [integraciones]=3014 [notificaciones]=3015
  [facturacion]=3016 [contabilidad]=3017 [mercadeo]=3018 [reportes]=3019)
ORDER=(catalogo ventas clientes mesa notificaciones facturacion reportes integraciones contabilidad mercadeo)
ready() { local p=$1 i; for i in $(seq 1 90); do curl -fsS -o /dev/null --max-time 3 "localhost:$p/health/ready" && return 0; sleep 2; done; return 1; }
stop_svc() { fuser -k "${PORT[$1]}/tcp" >/dev/null 2>&1 || true; sleep 2; }
start_svc() {
  local s=$1 heap=""
  case "$s" in contabilidad|mercadeo) heap="--max-old-space-size=192" ;; esac
  ( cd "services/$s" && setsid node $heap --env-file=.env dist/main.js > "$ROOT/.runs/$s.log" 2>&1 < /dev/null & )
  if ready "${PORT[$s]}"; then echo "$s ready (MemAvailable $(mem) MB)"; else echo "FAILED: $s not ready (.runs/$s.log)"; fail=1; fi
}
# /status.lag is a number or a map durable → pending; 0 everywhere = drained
lag0() {
  local p=$1 i
  for i in $(seq 1 120); do
    curl -fsS "localhost:$p/api/v1/status" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const l=JSON.parse(s).lag;const v=typeof l==="number"?[l]:Object.values(l??{});process.exit(v.every((x)=>Number(x)===0)?0:1)}catch{process.exit(1)}})' && return 0
    sleep 5
  done
  return 1
}
stack_ok() {
  local now; now=$(cut -d. -f1 /proc/uptime)
  if [ "$now" -lt "$UPTIME0" ]; then
    echo "distro restarted (uptime $now < $UPTIME0): stack:up and the services again (M3)"
    UPTIME0=$now; corepack pnpm stack:up >/dev/null 2>&1 || true; sleep 20
    for s in "${ORDER[@]}"; do curl -fsS -o /dev/null "localhost:${PORT[$s]}/health/ready" || start_svc "$s"; done
  fi
  docker compose ps --format '{{.Service}} {{.Status}}' | grep -E 'unhealthy|starting' && { echo "FAILED: stack not healthy"; fail=1; return 1; }
  return 0
}
dlq_snapshot() { docker run --rm --network vijor_default natsio/nats-box:latest nats --server nats://nats:4222 stream subjects VIJOR_DLQ 'dlq.>' --json < /dev/null 2>/dev/null || echo '{}'; }

# ── 1. stack ─────────────────────────────────────────────────────────────────────────────────────────────────────
step "1. stack:up (core + auth + pdf)"
run corepack pnpm stack:up
for i in $(seq 1 60); do docker compose ps --format '{{.Status}}' | grep -Eq 'starting|unhealthy' || break; sleep 5; done
docker compose ps --format '{{.Service}} {{.Status}}'; echo "MemAvailable $(mem) MB"
run bash infra/keycloak/seed-dev-users.sh   # idempotent; needed after a fresh Keycloak volume (CLAUDE.md)

# ── 2. retirement of the monitoring service (dev) ──────────────────────────────────────────────────────────────────
step "2. retire-monitoreo --dev"
# retire-monitoreo.sh exit codes (docs/runbooks/deploy.md 12b): 0 ok · 1 step failed · 2 usage · 3 lag (dev: re-run with
# --ignore-lag) · 4 Docker missing → WAIT_DOCKER · 5 hand-over column missing · 6 COPY_TO_ONEDRIVE stop
retire_wait_docker() { echo "WAIT_DOCKER: retire-monitoreo.sh found no Docker (exit 4)"; echo; echo "RESULT fail=$fail docker=0"; exit 4; }
if [ "${RETIRE_COPIED:-}" = 1 ]; then
  bash infra/deploy/retire-monitoreo.sh --dev --copied; rc=$?
  [ $rc = 3 ] && { echo "lag on old dev durables: --ignore-lag (counts above)"; bash infra/deploy/retire-monitoreo.sh --dev --copied --ignore-lag; rc=$?; }
  [ $rc = 4 ] && retire_wait_docker
  [ $rc = 0 ] || { echo "FAILED: retire --copied rc=$rc"; fail=1; }
else
  bash infra/deploy/retire-monitoreo.sh --dev; rc=$?
  [ $rc = 3 ] && { echo "lag on old dev durables: --ignore-lag (counts above)"; bash infra/deploy/retire-monitoreo.sh --dev --ignore-lag; rc=$?; }
  [ $rc = 4 ] && retire_wait_docker
  [ $rc = 5 ] && echo "retire stopped: a hand-over column is missing (exit 5), nothing was exported"
  # nothing exported (vijor_monitoreo absent in this dev volume): no file to copy, continue with --copied at once
  if [ $rc = 6 ] && [ -z "$(find .p8-retire -maxdepth 1 -type f \( -name '*.dump*' -o -name '*.csv' \) 2>/dev/null)" ]; then
    echo "retire: no dump/CSV exported (no vijor_monitoreo): nothing to copy, continuing with --copied"
    bash infra/deploy/retire-monitoreo.sh --dev --copied; rc=$?
    [ $rc = 3 ] && { bash infra/deploy/retire-monitoreo.sh --dev --copied --ignore-lag; rc=$?; }
    [ $rc = 4 ] && retire_wait_docker
  fi
  if [ $rc = 6 ]; then
    echo "COPY_TO_ONEDRIVE $ROOT/.p8-retire — copy the dump and the CSVs, then re-run with RETIRE_COPIED=1"
    echo; echo "RESULT fail=$fail docker=1"; exit 6
  fi
  [ $rc = 0 ] || { echo "FAILED: retire rc=$rc"; fail=1; }
fi

# ── 3. integraciones DB/stream, services, seeds ────────────────────────────────────────────────────────────────────
step "3. role/DB integraciones (password by stdin), streams, services"
stack_ok
pw=$(sed -n 's#^DATABASE_URL=postgres://integraciones:\([^@]*\)@.*#\1#p' services/integraciones/.env)
{ printf '\\set pw %s\n' "'$pw'"; cat <<'SQL'
SELECT 'CREATE ROLE integraciones LOGIN PASSWORD ' || quote_literal(:'pw') WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='integraciones') \gexec
SELECT 'CREATE DATABASE vijor_integraciones OWNER integraciones' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname='vijor_integraciones') \gexec
SQL
} | docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 -q -f -' ||{ echo "FAILED: integraciones role/db"; fail=1; }
unset pw
run docker compose run --rm --no-deps nats-init
for s in "${ORDER[@]}"; do stop_svc "$s"; done
for s in "${ORDER[@]}"; do
  start_svc "$s"
  case "$s" in contabilidad) lag0 3017 || echo "warn: contabilidad lag not 0 yet" ;; mercadeo) lag0 3018 || echo "warn: mercadeo lag not 0 yet" ;; esac
done
# after the first boot of integraciones: contract events of accounts it does not know yet are skipped by design, and
# accounts older than the 30-day replay exist only after this republish (integraciones' account read model)
run curl -fsS -X POST -H 'content-type: application/json' -d '{}' localhost:3012/api/v1/admin/republish
run bash -c "cd services/catalogo && corepack pnpm exec tsx --env-file=.env src/seed.ts"
run curl -fsS -X POST -H 'content-type: application/json' -d '{}' localhost:3010/api/v1/admin/republish
# Dev baseline after a fresh catalogo volume (go-live checklist §G "Dev today"): the three catalogue-only promises that
# no demo switches (prices, free installation, free 2-hour visit) are ON in dev; the web e2e (plans, booking) and
# demo:phase3 step 14 read them. Every other flag is left to the demos that prove it. Never outside dev.
step "3a. dev flag baseline (precios_planes, instalacion_gratis, visita_gratis_2h)"
for k in precios_planes instalacion_gratis visita_gratis_2h; do
  run curl -fsS -o /dev/null -X PUT -H 'content-type: application/json' -d '{"implemented":true}' "localhost:3010/api/v1/flags/$k"
done
step "3b. notificaciones: technical templates retired, reporte_mensual e-mail v2 / WhatsApp v1"
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d vijor_notificaciones -AtF "|" -c "$1"' sh "select code, channel, active, version, coalesce(wa_template_name, '') from templates where code in ('enlace_caido','enlace_recuperado','enlace_recuperado_credito','reclamo_operador','reclamo_operador_credito','monitoreo_sin_control','monitoreo_control_restablecido','reporte_mensual') order by code, channel, version" > .runs/p8-templates.txt \
  || { echo "FAILED: templates query"; fail=1; }
cat .runs/p8-templates.txt
# RETIRED_TEMPLATES of services/notificaciones/src/domain/templates.ts: 9 (code, channel, version) rows, inactive
node -e '
const rows = require("fs").readFileSync(".runs/p8-templates.txt", "utf8").trim().split("\n").filter(Boolean).map((l) => { const [code, channel, active, version, wa] = l.split("|"); return { code, channel, active: active === "t", version: Number(version), wa }; });
const RETIRED = [["enlace_caido","whatsapp",2],["enlace_recuperado","whatsapp",2],["enlace_recuperado_credito","whatsapp",2],["reclamo_operador","email",3],["reclamo_operador_credito","email",2],["monitoreo_sin_control","whatsapp",2],["monitoreo_sin_control","email",2],["monitoreo_control_restablecido","whatsapp",2],["monitoreo_control_restablecido","email",2]];
const bad = [];
for (const [c, ch, v] of RETIRED) { const own = rows.filter((r) => r.code === c && r.channel === ch); if (own.length && !own.some((r) => r.version === v && !r.active)) bad.push(`${c}/${ch} v${v} inactive missing`); }
for (const r of rows.filter((r) => r.code !== "reporte_mensual" && r.active)) bad.push(`${r.code}/${r.channel} v${r.version} still active`);
const active = (ch) => rows.filter((r) => r.code === "reporte_mensual" && r.channel === ch && r.active);
const em = active("email"), wa = active("whatsapp");
if (!(em.length === 1 && em[0].version === 2)) bad.push(`reporte_mensual email active ${JSON.stringify(em)} (want v2)`);
if (!(wa.length === 1 && wa[0].version === 1 && wa[0].wa === "vijor_reporte_mensual")) bad.push(`reporte_mensual whatsapp active ${JSON.stringify(wa)} (want v1 vijor_reporte_mensual)`);
for (const b of bad) console.log("FAILED: " + b);
console.log(bad.length ? `${bad.length} template problems` : "ok: 9 technical templates inactive at their RETIRED_TEMPLATES version; reporte_mensual e-mail v2, WhatsApp v1 vijor_reporte_mensual");
process.exit(bad.length ? 1 : 0);' || fail=1
dlq_snapshot > .runs/p8-dlq-before.json

# ── 4. full tests per service (service stopped during its own run) ───────────────────────────────────────────────
step "4. integration tests"
# each service's full vitest with its .env exported and the service stopped (integraciones: test/support.ts overrides
# ENV_NAME=test, NETOPS_MODE=simulated and the webhook secret; webhook/customers/ping .int tests use the dev DB)
run corepack pnpm --filter @vijor/events test
run env PG_PORT="${PG_PORT:-5433}" corepack pnpm --filter @vijor/service-kit test
for s in catalogo ventas clientes mesa integraciones notificaciones facturacion reportes contabilidad mercadeo; do
  stack_ok
  stop_svc "$s"
  # ventas: its int files share the dev database and outbox; each now cleans only its own run-stamped leads and asserts
  # outbox rows by aggregate id (round-4 fix), and they still run one file at a time
  par=""; [ "$s" = ventas ] && par="-- --no-file-parallelism"
  run bash -c "set -a; . services/$s/.env; set +a; corepack pnpm --filter @vijor/$s test $par"
  start_svc "$s"
done
run corepack pnpm --filter @vijor/ops test:int
run curl -fsS -X POST -H 'content-type: application/json' -d '{}' localhost:3010/api/v1/admin/republish

# ── 5. apps and e2e ──────────────────────────────────────────────────────────────────────────────────────────────
step "5. apps + e2e"
stack_ok
set -a; eval "$(grep -E '^E2E_[A-Z_]+=' .env 2>/dev/null)"; set +a
next_start() { ( cd "apps/$1" && setsid corepack pnpm exec next start -p "$2" -H 0.0.0.0 > "$ROOT/.runs/$1.log" 2>&1 < /dev/null & ); for i in $(seq 1 60); do curl -fsS -o /dev/null --max-time 3 "localhost:$2/${3:-}" && return 0; sleep 2; done; echo "FAILED: $1 not up"; fail=1; }
fuser -k 3100/tcp 3101/tcp 3102/tcp 3103/tcp >/dev/null 2>&1 || true
# e2e with its expected Playwright summary ("N passed" / "N skipped"; "-" = not checked); the log stays in .runs/
e2e_expect() {
  local label=$1 want_p=$2 want_s=$3; shift 3
  local log="$ROOT/.runs/e2e-$label.log" rc p s
  step "e2e $label (expect passed=$want_p skipped=$want_s): $*"
  "$@" 2>&1 | tee "$log"; rc=${PIPESTATUS[0]}
  p=$(sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -Eo '^[[:space:]]*[0-9]+ passed' | tail -1 | grep -Eo '[0-9]+'); p=${p:-0}
  s=$(sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -Eo '^[[:space:]]*[0-9]+ skipped' | tail -1 | grep -Eo '[0-9]+'); s=${s:-0}
  if [ "$rc" = 0 ] && { [ "$want_p" = - ] || [ "$p" = "$want_p" ]; } && { [ "$want_s" = - ] || [ "$s" = "$want_s" ]; }; then
    echo "ok: e2e $label $p passed, $s skipped"
  else echo "FAILED: e2e $label rc=$rc passed=$p (want $want_p) skipped=$s (want $want_s)"; fail=1; fi
}
next_start erp 3101 login; next_start web 3100 robots.txt
# ISR warm-up (runbook cutover.md: the web build bakes build-time fallbacks; ISR replaces them on the first requests):
# one pass, wait past REVALIDATE_SECONDS, a second pass that regenerates, then a third that is served fresh
rv=$(grep -E '^REVALIDATE_SECONDS=' apps/web/.env 2>/dev/null | cut -d= -f2); rv=${rv:-60}
for pass in 1 2 3 4; do
  for pg in / /soporte-ti /internet /agenda /otros-servicios /catalogo /wifi /contacto; do curl -s -o /dev/null --max-time 20 "localhost:3100$pg" || true; done
  sleep 10
  # pages older than REVALIDATE_SECONDS regenerate on the first pass; otherwise wait one period and pass again
  if [ "$pass" -ge 2 ] && curl -s --max-time 20 localhost:3100/soporte-ti | grep -q 'data-testid="plan-negocio"'; then break; fi
  [ "$pass" -ge 2 ] && sleep "$rv"
done
echo "web warmed up (REVALIDATE_SECONDS=$rv)"
e2e_expect web - - corepack pnpm e2e
# erp 29 = `playwright test --list` of apps/erp without @integraciones-down: contabilidad 3, erp 1, facturacion 6,
# integraciones 3, mercadeo 3, portal-admin 12, tickets 1; the @integraciones-down run is unavailable.spec.ts (2)
e2e_expect erp 29 - corepack pnpm e2e:erp
stop_svc integraciones
e2e_expect erp-integraciones-down 2 - env E2E_INTEGRACIONES_DOWN=1 bash tools/e2e/run-e2e.sh erp
start_svc integraciones
next_start tecnico 3103 login; e2e_expect tecnico 3 - corepack pnpm e2e:tecnico; fuser -k 3103/tcp >/dev/null 2>&1 || true
# portal: the equipos test expects `equipment-intro` (mesa's commercial register, no RMM fields, no links panel)
next_start portal 3102 login; e2e_expect portal 18 2 corepack pnpm e2e:portal
if bash tools/e2e/portal-mfa-user.sh create; then
  fuser -k 3102/tcp >/dev/null 2>&1 || true
  ( cd apps/portal && PORTAL_MFA_ENFORCED=true setsid corepack pnpm exec next start -p 3102 -H 0.0.0.0 > "$ROOT/.runs/portal.log" 2>&1 < /dev/null & )
  sleep 15
  e2e_expect portal-mfa 2 - bash -c "set -a; . /tmp/portal-mfa-user.env; set +a; corepack pnpm e2e:portal-mfa"
  bash tools/e2e/portal-mfa-user.sh delete || { echo "FAILED: portal-mfa-user delete"; fail=1; }
else echo "FAILED: portal-mfa-user create"; fail=1; fi
fuser -k 3102/tcp 3103/tcp >/dev/null 2>&1 || true   # portal and tecnico stay stopped during the demos (RAM)

# ── 6. demos ─────────────────────────────────────────────────────────────────────────────────────────────────────
step "6. demos"
export REVALIDATE_SECONDS=$(grep -E '^REVALIDATE_SECONDS=' apps/web/.env 2>/dev/null | cut -d= -f2)
for d in phase0 phase1 phase2 phase3; do stack_ok; run corepack pnpm demo:$d; done
curl -fsS localhost:3010/api/v1/flags > .runs/p8-flags-after-demo3.json || { echo "FAILED: flags snapshot"; fail=1; }
for d in a1 phase4 phase5 phase6 phase8; do stack_ok; run corepack pnpm demo:$d; done
echo "MemAvailable $(mem) MB before images:build"
run bash tools/docker/build-images.sh
stack_ok; run corepack pnpm demo:phase7

# ── 7. final ─────────────────────────────────────────────────────────────────────────────────────────────────────
step "7. final checks"
dlq_snapshot > .runs/p8-dlq-after.json
if cmp -s .runs/p8-dlq-before.json .runs/p8-dlq-after.json; then echo "ok: DLQ unchanged since step 3"; else echo "FAILED: DLQ changed"; diff .runs/p8-dlq-before.json .runs/p8-dlq-after.json; fail=1; fi
node -e '
const a=require("./.runs/p8-flags-after-demo3.json");
fetch("http://localhost:3010/api/v1/flags").then(r=>r.json()).then(b=>{
  const m=new Map(a.map(f=>[f.key,f.implemented])); const d=b.filter(f=>m.get(f.key)!==f.implemented).map(f=>f.key);
  console.log(d.length?`flags changed after demo:phase3: ${d.join(", ")} (demos 4/5 may switch their own proven flags ON)`:"ok: flags equal to the snapshot after demo:phase3");
});' || fail=1
run node tools/demo/phase8.mjs --check-flag-locks
step "git status (expected paths only)"; git status --short | head -200
step ".env modes"
bad=$(find . -name .env -not -path '*/node_modules/*' ! -perm 600 | head -20)
if [ -z "$bad" ]; then echo "ok: every .env is 600"; else echo "FAILED: .env not 600: $bad"; fail=1; fi

echo; echo "RESULT fail=$fail docker=1"; exit $fail
