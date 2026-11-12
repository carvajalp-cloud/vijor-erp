#!/usr/bin/env bash
# Shared helpers of deploy.sh and rollback.sh (sourced; never run alone). Needs $ENV set by the caller.
# Every docker compose call goes through infra/compose/vijor.sh (env file mode 600, /etc/vijor-host guard).

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_DIR="$(cd "$DEPLOY_DIR/../compose" && pwd)"
STATE_DIR="$COMPOSE_DIR/state"

OBS_COMPONENTS="obs-config prometheus alertmanager loki tempo otel-collector grafana node-exporter nats-exporter uptime-kuma"
ONE_SHOTS="nats-init garage-init obs-config"
FIRST_PARTY="keycloak catalogo ventas clientes mesa integraciones notificaciones facturacion contabilidad mercadeo reportes web erp portal tecnico edge ops obs-config"
LAG_WAIT="contabilidad mercadeo"

say() { echo "[$(date -u +%H:%M:%S)] $*"; }
fail() { echo "ERROR: $*" >&2; exit 2; }

in_list() { local x="$1"; shift; for y in $*; do [ "$x" = "$y" ] && return 0; done; return 1; }

# docker compose of this environment; obs components need their profile
V() { bash "$COMPOSE_DIR/vijor.sh" "$ENV" "$@"; }
VC() { # VC <component> <compose args…>: adds --profile obs for observability components
  local c="$1"; shift
  if in_list "$c" $OBS_COMPONENTS; then V --profile obs "$@"; else V "$@"; fi
}

env_file() {
  if [ -n "${VIJOR_ENV_FILE:-}" ]; then echo "$VIJOR_ENV_FILE"; return; fi
  case "$ENV" in staging) echo "$COMPOSE_DIR/.env.staging" ;; prod) echo "$COMPOSE_DIR/.env.production" ;; rehearsal) echo "$COMPOSE_DIR/.env.rehearsal" ;; esac
}
# kv_get <file> <KEY>: last value of KEY in an env-style file ("" when absent); never used for secrets in output
kv_get() {
  [ -f "$1" ] || { echo ""; return; }
  grep -E "^[[:space:]]*$2=" "$1" | tail -1 | sed -E "s/^[[:space:]]*$2=//; s/^\"(.*)\"\$/\\1/; s/^'(.*)'\$/\\1/; s/[[:space:]]+#.*\$//"
}
kv_set() { # kv_set <file> <KEY> <value>  (file created with mode 600)
  local f="$1" k="$2" v="$3" tmp
  mkdir -p "$(dirname "$f")"
  [ -f "$f" ] || { : > "$f"; chmod 600 "$f"; }
  tmp="$(mktemp "$f.XXXX")"
  grep -vE "^$k=" "$f" > "$tmp" || true
  echo "$k=$v" >> "$tmp"
  chmod 600 "$tmp"; mv "$tmp" "$f"
}

tag_var() { local c="$1"; [ "$c" = obs-config ] && c=ops; echo "TAG_$(echo "$c" | tr 'a-z-' 'A-Z_')"; }
web_variant() { case "$ENV" in prod) echo prod ;; staging) echo staging ;; *) echo rehearsal ;; esac; }
tag_for() { # tag_for <component> <release tag>: web images are per environment (NEXT_PUBLIC_* inlined)
  if [ "$1" = web ]; then echo "$2-$(web_variant)"; else echo "$2"; fi
}
current_tag() { # tags file → env file TAG_<NAME> → env file VIJOR_TAG
  local var t; var="$(tag_var "$1")"
  t="$(kv_get "$STATE_DIR/$ENV.tags" "$var")"
  [ -n "$t" ] || t="$(kv_get "$(env_file)" "$var")"
  if [ -z "$t" ] && [ "$1" != web ]; then t="$(kv_get "$(env_file)" VIJOR_TAG)"; fi
  echo "${t:-none}"
}

# health of every container of a component: healthy | starting | failed:<why>
health_of() {
  local c="$1" ids id st h rc any=0 starting=0
  ids="$(VC "$c" ps -q "$c" 2>/dev/null || true)"
  for id in $ids; do
    any=1
    read -r st h rc < <(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} {{.RestartCount}}' "$id" 2>/dev/null || echo "gone none 0")
    case "$st" in
      exited|dead|gone) echo "failed:$st"; return ;;
      restarting) echo "failed:restarting"; return ;;
    esac
    [ "${rc:-0}" -ge 2 ] && { echo "failed:restarted-$rc"; return; }
    case "$h" in
      healthy|none) ;;
      unhealthy) echo "failed:unhealthy"; return ;;
      *) starting=1 ;;
    esac
  done
  [ "$any" = 1 ] || { echo "failed:no-container"; return; }
  [ "$starting" = 1 ] && echo starting || echo healthy
}
wait_healthy() { # wait_healthy <component> <seconds>
  local c="$1" limit="$2" t=0 s
  while :; do
    s="$(health_of "$c")"
    case "$s" in healthy) return 0 ;; failed:*) say "$c: $s"; return 1 ;; esac
    [ "$t" -ge "$limit" ] && { say "$c: not healthy after ${limit}s ($s)"; return 1; }
    sleep 5; t=$((t + 5))
  done
}
# contabilidad / mercadeo: every durable of /api/v1/status .lag at 0 (node is in the image; no wget/jq needed)
wait_lag_zero() {
  local c="$1" limit="$2" t=0
  local js='fetch("http://127.0.0.1:3000/api/v1/status").then(r=>r.json()).then(s=>{const v=Object.values(s.lag||{});process.exit(v.length>0&&v.every(x=>x===0)?0:1)}).catch(()=>process.exit(1))'
  while :; do
    if VC "$c" exec -T "$c" node -e "$js" </dev/null >/dev/null 2>&1; then return 0; fi
    [ "$t" -ge "$limit" ] && { say "$c: lag not 0 after ${limit}s"; return 1; }
    sleep 10; t=$((t + 10))
  done
}
timeout_for() { case "$1" in keycloak) echo "${KEYCLOAK_HEALTH_TIMEOUT:-300}" ;; *) echo "${HEALTH_TIMEOUT:-180}" ;; esac; }

# components of order.txt as "<group> <component>" lines (comments stripped)
order_lines() {
  sed -E 's/#.*$//' "$DEPLOY_DIR/order.txt" | awk 'NF > 1 { for (i = 2; i <= NF; i++) print $1, $i }'
}

SUMMARY=()
summary_add() { SUMMARY+=("$(printf '%-16s %-26s %-26s %-10s %6s  %s' "$1" "$2" "$3" "$4" "$5" "${6:-}")"); }
summary_print() {
  echo
  printf '%-16s %-26s %-26s %-10s %6s  %s\n' COMPONENT PREVIOUS NEW HEALTH SECS NOTE
  local l; for l in "${SUMMARY[@]}"; do echo "$l"; done
  echo
}

# A Docker root that is not a local path (Docker Desktop with WSL integration keeps it in its own VM) is measured from a
# throwaway container, whose overlay sits on that data disk; a native Docker root is measured with df as before.
disk_free_gb() {
  if [ -e "$1" ]; then df -Pk "$1" 2>/dev/null | awk 'NR == 2 { print int($4 / 1048576) }'
  else docker run --rm --entrypoint df natsio/nats-box:latest -Pk / 2>/dev/null | awk 'NR == 2 { print int($4 / 1048576) }'; fi
}
