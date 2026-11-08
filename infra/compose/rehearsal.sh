#!/usr/bin/env bash
# rehearsal.sh up|check|down       (D32, CONTRACT §20 step 6, §11.3) — dev server only, never staging/prod.
#
# up     MemAvailable ≥ 1400 MB (else exit 3, SKIPPED); writes .env.rehearsal (mode 600) from the example with
#        fresh random secrets and a throwaway age key in REHEARSAL_DIR (/tmp, mode 700); starts the explicit
#        subset postgres, nats, redis (+ nats-init) and two catalogo replicas on the empty database (proves the
#        advisory-locked migrations: exactly one applied set), then ventas, web, edge through deploy.sh.
# check  automatic rollback (vijor/catalogo:p7-broken), edge headers / rate limits / 404s / api allow-list,
#        hairpin through the T1 aliases, ISR write check, dev endpoint refused, Turnstile test secrets (egress
#        only), catalogue seed `node dist/seed.js` inside the image, restore --mode replace --drop-previous of
#        vijor_catalogo. Prints "REHEARSAL CHECK: OK|FAILED (n)".
# down   always safe: `compose down` (no named volumes exist), anonymous volumes of the project removed,
#        .env.rehearsal, state/rehearsal.tags*, REHEARSAL_DIR and vijor/catalogo:p7-broken removed.
# Images needed (built beforehand by tools/docker/build-images.sh): vijor/{catalogo,ventas,edge,ops}:p7 and
# vijor/web:p7-rehearsal. Ports: 127.0.0.1:18080 / 18443 only. Project: vijor-rehearsal.
set -uo pipefail
ENV=rehearsal
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../deploy" && pwd)/lib.sh"

DIR="$COMPOSE_DIR"
ENVF="$DIR/.env.rehearsal"
RDIR="${REHEARSAL_DIR:-/tmp/vijor-rehearsal}"
APEX=rehearsal.vijor.test
HTTPS_PORT=18443
IMAGES="vijor/catalogo:p7 vijor/ventas:p7 vijor/web:p7-rehearsal vijor/edge:p7 vijor/ops:p7"
TAG=p7

mem_mb() { awk '/MemAvailable/ { print int($2 / 1024) }' /proc/meminfo; }

down() {
  say "rehearsal down"
  if [ -f "$ENVF" ]; then V down --remove-orphans --timeout 20 </dev/null >/dev/null 2>&1 || true; fi
  # leftovers by label (also when the env file is gone): containers, anonymous volumes, networks
  docker ps -aq --filter label=com.docker.compose.project=vijor-rehearsal | xargs -r docker rm -f >/dev/null 2>&1 || true
  docker volume ls -q --filter label=com.docker.compose.project=vijor-rehearsal | xargs -r docker volume rm >/dev/null 2>&1 || true
  docker network ls -q --filter label=com.docker.compose.project=vijor-rehearsal | xargs -r docker network rm >/dev/null 2>&1 || true
  docker image rm vijor/catalogo:p7-broken >/dev/null 2>&1 || true
  rm -f "$ENVF" "$STATE_DIR/rehearsal.tags" "$STATE_DIR/rehearsal.tags.prev"
  rm -rf "$RDIR"
  local left; left="$(docker ps -aq --filter label=com.docker.compose.project=vijor-rehearsal | wc -l)"
  say "rehearsal down: containers left $left"
}

up() {
  local m; m="$(mem_mb)"
  if [ "$m" -lt 1400 ]; then say "SKIPPED (memory): MemAvailable ${m} MB < 1400 MB"; exit 3; fi
  local i missing=""
  for i in $IMAGES; do docker image inspect "$i" >/dev/null 2>&1 || missing="$missing $i"; done
  [ -z "$missing" ] || { echo "missing images:$missing — run: bash tools/docker/build-images.sh catalogo ventas web edge ops" >&2; exit 2; }
  if docker ps -q --filter label=com.docker.compose.project=vijor-rehearsal | grep -q .; then
    echo "a vijor-rehearsal project is already running — run 'rehearsal.sh down' first" >&2; exit 2
  fi
  up_inner || { say "rehearsal up failed — cleaning up"; down; exit 1; }
  say "rehearsal up: OK (MemAvailable $(mem_mb) MB)"
}

up_inner() {

  # work dir, throwaway age key (never printed), dummy secret file
  rm -rf "$RDIR"; mkdir -p "$RDIR/target"; chmod 700 "$RDIR"
  docker run --rm --network none --memory 64m --entrypoint age-keygen vijor/ops:p7 2>/dev/null > "$RDIR/key" || return 1
  chmod 600 "$RDIR/key"
  local rcpt; rcpt="$(grep -oE 'age1[0-9a-z]{58}' "$RDIR/key" | head -1)"
  [ -n "$rcpt" ] || { echo "could not create the throwaway age key" >&2; return 1; }
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$RDIR/dummy-secret"; chmod 600 "$RDIR/dummy-secret"

  # env file: CHANGE_ME → random hex; recipients and work dir set; mode 600 before any secret is written
  umask 077
  : > "$ENVF"; chmod 600 "$ENVF"
  local line key
  while IFS= read -r line || [ -n "$line" ]; do
    key="${line%%=*}"
    case "$line" in
      *=CHANGE_ME) echo "$key=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')" ;;
      BACKUP_AGE_RECIPIENTS=*) echo "BACKUP_AGE_RECIPIENTS=$rcpt" ;;
      REHEARSAL_DIR=*) echo "REHEARSAL_DIR=$RDIR" ;;
      REVALIDATE_SECONDS=*) echo "REVALIDATE_SECONDS=5" ;;          # ISR write check revalidates quickly
      *) echo "$line" ;;
    esac
  done < "$DIR/.env.rehearsal.example" >> "$ENVF" || return 1
  # S3 keys keep Garage's format even though Garage is not part of the rehearsal
  kv_set "$ENVF" S3_ACCESS_KEY "GK$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  # NATS parses the password unquoted: it must start with a letter (a hex value like 3e45… is a number)
  kv_set "$ENVF" NATS_PASSWORD "n$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  umask 022

  say "MemAvailable $(mem_mb) MB — config"
  V config -q </dev/null || return 1
  say "infra: postgres nats redis"
  V up -d --no-deps postgres nats redis </dev/null || return 1
  wait_healthy postgres 120 || return 1
  wait_healthy nats 60 || return 1
  wait_healthy redis 60 || return 1
  V run --rm --no-deps nats-init </dev/null | tail -2 || return 1

  say "catalogo ×2 on the empty database (migrations under the advisory lock)"
  V up -d --no-deps --scale catalogo=2 catalogo </dev/null || return 1
  wait_healthy catalogo "${HEALTH_TIMEOUT:-180}" || return 1
  local n_ids; n_ids="$(V ps -q catalogo | wc -l)"
  local applied journal
  applied="$(V exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d vijor_catalogo -Atc "select count(*) from drizzle.__drizzle_migrations"' </dev/null | tr -d '[:space:]')"
  journal="$(docker run --rm --network none --entrypoint node vijor/catalogo:p7 -e 'console.log(require("/app/drizzle/meta/_journal.json").entries.length)' 2>/dev/null | tr -d '[:space:]')"
  say "catalogo replicas healthy: $n_ids; migrations applied: $applied; journal entries: $journal"
  [ "$n_ids" = 2 ] && [ -n "$applied" ] && [ "$applied" = "$journal" ] || { echo "MIGRATION CHECK FAILED" >&2; return 1; }

  say "deploy.sh rehearsal $TAG --only catalogo,ventas,web,edge"
  HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}" bash "$DEPLOY_DIR/deploy.sh" rehearsal "$TAG" --only catalogo,ventas,web,edge --yes || return 1
}

# ── check ─────────────────────────────────────────────────────────────────────────────────────────
FAILS=0
ok()  { echo "  ✔ $*"; }
bad() { echo "  ✘ $*"; FAILS=$((FAILS + 1)); }
skp() { echo "  SKIPPED $*"; }
edge_curl() { # edge_curl <host> <curl args…> (TLS through the loopback port, internal CA)
  local host="$1"; shift
  curl -sk --max-time 15 --resolve "$host:$HTTPS_PORT:127.0.0.1" "$@"
}
code_of() { local host="$1" path="$2"; shift 2; edge_curl "$host" -o /dev/null -w '%{http_code}' "$@" "https://$host:$HTTPS_PORT$path"; }

check() {
  [ -f "$ENVF" ] || { echo "rehearsal is not up" >&2; exit 2; }
  local c h out

  echo "== automatic rollback (p7-broken) =="
  printf 'FROM vijor/catalogo:p7\nCMD ["node","-e","process.exit(1)"]\n' | docker build -q -t vijor/catalogo:p7-broken - >/dev/null
  out="$(HEALTH_TIMEOUT=90 bash "$DEPLOY_DIR/deploy.sh" rehearsal p7-broken --only catalogo --yes 2>&1)"; c=$?
  echo "$out" | sed -n '/^COMPONENT/,$p' | head -6
  docker image rm vijor/catalogo:p7-broken >/dev/null 2>&1 || true
  if [ "$c" = 1 ] && echo "$out" | grep -q 'rolled back' && [ "$(current_tag catalogo)" = "$TAG" ] && [ "$(health_of catalogo)" = healthy ]; then
    ok "deploy p7-broken exit 1, catalogo back on $TAG and healthy, summary says rolled back"
  else bad "automatic rollback (exit $c, tag $(current_tag catalogo), health $(health_of catalogo))"; fi

  echo "== edge: web through https://$APEX:$HTTPS_PORT =="
  h="$(edge_curl "$APEX" -D - -o /dev/null "https://$APEX:$HTTPS_PORT/")"
  [ "$(echo "$h" | head -1 | grep -c ' 200')" = 1 ] && ok "web / → 200" || bad "web / → $(echo "$h" | head -1)"
  for hd in strict-transport-security x-content-type-options x-frame-options referrer-policy content-security-policy cross-origin-opener-policy permissions-policy; do
    n="$(echo "$h" | grep -ic "^$hd:")"
    [ "$n" = 1 ] && ok "$hd: one line" || bad "$hd: $n lines"
  done
  [ "$(echo "$h" | grep -ic '^server:')" = 0 ] && ok "no Server header" || bad "Server header present"
  for p in /metrics /health/ready /api/catalogo/api/v1/plans /api/v1/dev/outbox; do
    c="$(code_of "$APEX" "$p")"; [ "$c" = 404 ] && ok "$APEX$p → 404" || bad "$APEX$p → $c"
  done
  c="$(code_of "api.$APEX" /healthz)"; [ "$c" = 200 ] && ok "api /healthz → 200" || bad "api /healthz → $c"
  for p in / /metrics /api/v1/plans /catalogo/v1/plans; do
    c="$(code_of "api.$APEX" "$p")"; [ "$c" = 404 ] && ok "api $p → 404 (allow-list)" || bad "api $p → $c"
  done
  # edge-generated error (erp is not part of the rehearsal → upstream down → 502) keeps the §8.3 headers
  h="$(edge_curl "erp.$APEX" -D - -o /dev/null "https://erp.$APEX:$HTTPS_PORT/robots.txt")"
  [ "$(echo "$h" | head -1 | grep -c ' 502')" = 1 ] && ok "erp (upstream down) → 502" || bad "erp (upstream down) → $(echo "$h" | head -1)"
  for hd in strict-transport-security x-content-type-options x-frame-options referrer-policy; do
    n="$(echo "$h" | grep -ic "^$hd:")"
    [ "$n" = 1 ] && ok "502 $hd: one line" || bad "502 $hd: $n lines"
  done
  [ "$(echo "$h" | grep -ic '^server:')" = 0 ] && ok "502 no Server header" || bad "502 Server header present"

  echo "== edge: rate limits =="
  local codes="" i
  for i in $(seq 1 11); do
    codes="$codes $(code_of "$APEX" /api/leads -X POST -H 'content-type: application/json' --data '{}')"
  done
  [ "$(echo "$codes" | awk '{ print $11 }')" = 429 ] && [ "$(echo "$codes" | awk '{ for (i = 1; i <= 10; i++) if ($i == 429) n++; print n + 0 }')" = 0 ] \
    && ok "POST /api/leads: 11th → 429 ($codes )" || bad "POST /api/leads codes:$codes"
  local n429
  # 60 requests within the minute, 12 at a time (erp is not part of the rehearsal: each answer is a fast 502 or a 429)
  n429="$(seq 1 60 | xargs -P 12 -I{} curl -sk --max-time 15 --resolve "erp.$APEX:$HTTPS_PORT:127.0.0.1" -o /dev/null -w '%{http_code}\n' "https://erp.$APEX:$HTTPS_PORT/api/auth/session" | grep -c '^429$')"
  [ "$n429" = 0 ] && ok "60 GET erp /api/auth/session → no 429 (M3)" || bad "erp /api/auth/session got $n429 × 429"

  echo "== hairpin through the T1 aliases (B5) =="
  local js_get='require("https").get({host:process.argv[1],path:"/robots.txt",rejectUnauthorized:false},r=>process.exit(r.statusCode===200?0:1)).on("error",()=>process.exit(2))'
  local js_tls='const s=require("tls").connect({host:process.argv[1],port:443,servername:process.argv[1],rejectUnauthorized:false},()=>{s.end();process.exit(0)});s.on("error",()=>process.exit(2))'
  V exec -T web node -e "$js_get" "$APEX" </dev/null && ok "web → https://$APEX/robots.txt through the edge alias" || bad "hairpin to $APEX"
  V exec -T web node -e "$js_tls" "id.$APEX" </dev/null && ok "web → id.$APEX:443 TLS handshake through the alias" || bad "hairpin TLS to id.$APEX"

  echo "== web ISR on a writable root (M5) and golden rule with an empty catalogue =="
  local body
  edge_curl "$APEX" -o /dev/null "https://$APEX:$HTTPS_PORT/"; sleep 7
  edge_curl "$APEX" -o /dev/null "https://$APEX:$HTTPS_PORT/"; sleep 3
  body="$(edge_curl "$APEX" "https://$APEX:$HTTPS_PORT/")"
  if V logs --no-color web 2>&1 | grep -qiE 'EROFS|EACCES|read-only file system'; then bad "web log shows a write error"; else ok "web served / three times after revalidation, no write error"; fi
  if echo "$body" | grep -qE 'Respuesta remota en 2 horas hábiles|Soporte ilimitado por WhatsApp'; then bad "a promise block rendered with every flag off"; else ok "no promise block (every flag off)"; fi

  echo "== dev simulators refused outside dev/test =="
  local js_dev='fetch("http://127.0.0.1:3000/api/v1/dev/outbox").then(r=>{console.log(r.status);process.exit([403,404].includes(r.status)?0:1)}).catch(()=>process.exit(2))'
  for s in catalogo ventas; do
    out="$(V exec -T "$s" node -e "$js_dev" </dev/null 2>/dev/null | head -1)"
    case "$out" in 403|404) ok "$s /api/v1/dev/outbox → $out" ;; *) bad "$s /api/v1/dev/outbox → ${out:-error}" ;; esac
  done

  echo "== Turnstile test secrets (D28) =="
  local js_ts='fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{method:"POST",body:new URLSearchParams({secret:process.argv[1],response:"XXXX.DUMMY.TOKEN.XXXX"}),signal:AbortSignal.timeout(8000)}).then(r=>r.json()).then(j=>console.log(String(j.success))).catch(()=>console.log("noegress"))'
  local pass fail
  pass="$(V exec -T ventas node -e "$js_ts" 1x0000000000000000000000000000000AA </dev/null 2>/dev/null | tail -1)"
  if [ "$pass" = noegress ] || [ -z "$pass" ]; then skp "Turnstile: no egress to challenges.cloudflare.com"
  else
    fail="$(V exec -T ventas node -e "$js_ts" 2x0000000000000000000000000000000AA </dev/null 2>/dev/null | tail -1)"
    [ "$pass" = true ] && [ "$fail" = false ] && ok "Turnstile: always-pass secret accepted, always-fail secret refused (from the ventas container)" || bad "Turnstile pass=$pass fail=$fail"
  fi

  echo "== catalogue seed inside the image (deploy.md step 9: run --rm --no-deps catalogo node dist/seed.js) =="
  local nplans
  if V run --rm --no-deps catalogo node dist/seed.js </dev/null >/dev/null 2>&1; then
    nplans="$(V exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d vijor_catalogo -Atc "select count(*) from public.plans"' </dev/null | tr -d '[:space:]')"
    [ "${nplans:-0}" -gt 0 ] 2>/dev/null && ok "node dist/seed.js ran in vijor/catalogo:$TAG ($nplans plans)" || bad "seed ran but plans = ${nplans:-?}"
  else bad "node dist/seed.js failed inside vijor/catalogo:$TAG"; fi

  echo "== restore --mode replace of vijor_catalogo (D19) =="
  local psql='psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d vijor_catalogo -Atc'
  V exec -T postgres sh -c "$psql \"create table if not exists public.rehearsal_marker(id int); truncate public.rehearsal_marker; insert into public.rehearsal_marker select generate_series(1,3)\"" </dev/null >/dev/null
  local before after
  before="$(V exec -T postgres sh -c "$psql \"select (select count(*) from drizzle.__drizzle_migrations)||'/'||(select count(*) from public.rehearsal_marker)\"" </dev/null | tr -d '[:space:]')"
  local OPS=(run --rm --no-deps --user "$(id -u):$(id -g)" ops)
  if V "${OPS[@]}" backup --only pg:vijor_catalogo </dev/null; then
    V exec -T postgres sh -c "$psql \"delete from public.rehearsal_marker\"" </dev/null >/dev/null
    V stop catalogo </dev/null >/dev/null 2>&1
    # --drop-previous: the replaced database is not kept as vijor_catalogo_pre_<stamp> (nothing left behind)
    if V "${OPS[@]}" restore --mode replace --only pg:vijor_catalogo --confirm rehearsal --set latest --drop-previous </dev/null; then
      V up -d --no-deps catalogo </dev/null >/dev/null 2>&1
      wait_healthy catalogo 120 || true
      after="$(V exec -T postgres sh -c "$psql \"select (select count(*) from drizzle.__drizzle_migrations)||'/'||(select count(*) from public.rehearsal_marker)\"" </dev/null | tr -d '[:space:]')"
      [ "$(health_of catalogo)" = healthy ] && [ -n "$before" ] && [ "$before" = "$after" ] \
        && ok "restore replace: catalogo healthy, counts migrations/marker $before = $after" || bad "restore replace: before $before after ${after:-?} health $(health_of catalogo)"
      local leftovers
      leftovers="$(V exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d postgres -Atc "select count(*) from pg_database where datname like '"'"'vijor_catalogo_pre_%'"'"' or datname like '"'"'restore_%'"'"'"' </dev/null | tr -d '[:space:]')"
      [ "$leftovers" = 0 ] && ok "restore replace: no vijor_catalogo_pre_* / restore_* database left (--drop-previous)" || bad "restore replace left ${leftovers:-?} databases behind"
    else
      V up -d --no-deps catalogo </dev/null >/dev/null 2>&1; bad "ops restore --mode replace failed"
    fi
  else bad "ops backup --only pg:vijor_catalogo failed"; fi

  echo
  echo "MemAvailable $(mem_mb) MB"
  if [ "$FAILS" = 0 ]; then echo "REHEARSAL CHECK: OK"; return 0; fi
  echo "REHEARSAL CHECK: FAILED ($FAILS)"; return 1
}

case "${1:-}" in
  up) up ;;
  check) check ;;
  down) down ;;
  *) echo "usage: rehearsal.sh up|check|down" >&2; exit 2 ;;
esac
