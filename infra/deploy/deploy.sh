#!/usr/bin/env bash
# deploy.sh <staging|prod|rehearsal> <tag> [--only a,b] [--skip a,b] [--republish-clientes] [--first-install] --yes
#
# CONTRACT §2 F1 (written and rehearsed; never run against staging/prod in Phase 7). Consumer-first order from
# order.txt (D8, §7.4): one component at a time with `up -d --no-deps`, Docker health wait (180 s; Keycloak
# 300 s), contabilidad/mercadeo also wait for /api/v1/status lag 0 (600 s). A component that fails is rolled
# back to its previous tag automatically and the script stops with exit 1. Post-deploy republish calls go
# through `ops admin` (vijor-ops token). Deployed tags: infra/compose/state/<env>.tags (+ .tags.prev).
#   --only / --skip   component or group names of order.txt (infra, 1…9, post, apps, edge, ops, obs)
#   --only post       standalone republish (after the catalogue seed or a database restore): runs the catalogo and
#                     mesa republish calls even though nothing was deployed in this run (no pre-deploy backup)
#   --republish-clientes  also POST clientes /api/v1/admin/republish (reportes booted late)
#   --first-install   prod only, when the project has no postgres yet: skips the mandatory pre-deploy backup
# Environment knobs: HEALTH_TIMEOUT (180), KEYCLOAK_HEALTH_TIMEOUT (300), LAG_TIMEOUT (600),
#   ABSENT_COMPONENTS ("" — components deliberately left out; written to state/<env>.tags for obs and Kuma).
set -uo pipefail
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

usage() { echo "usage: deploy.sh <staging|prod|rehearsal> <tag> [--only a,b] [--skip a,b] [--republish-clientes] [--first-install] --yes" >&2; exit 2; }
[ $# -ge 2 ] || usage
ENV="$1"; TAG="$2"; shift 2
case "$ENV" in staging|prod|rehearsal) ;; *) usage ;; esac
[[ "$TAG" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,100}$ ]] || fail "invalid tag '$TAG'"
[ "$TAG" != latest ] || fail "never deploy 'latest' (D6)"
ONLY=""; SKIP=""; YES=0; REPUB_CLIENTES=0; FIRST_INSTALL=0
while [ $# -gt 0 ]; do
  case "$1" in
    --only) ONLY="${2:-}"; shift 2 ;;
    --skip) SKIP="${2:-}"; shift 2 ;;
    --yes) YES=1; shift ;;
    --republish-clientes) REPUB_CLIENTES=1; shift ;;
    --first-install) FIRST_INSTALL=1; shift ;;
    *) usage ;;
  esac
done
[ "$YES" = 1 ] || fail "add --yes to confirm (nothing was changed)"
# --only post: the post calls run unconditionally (standalone republish); with any other selection they follow
# the components deployed in the same run.
POST_ONLY=0; [ "$ONLY" = post ] && POST_ONLY=1

# ── 1. preflight ──────────────────────────────────────────────────────────────────────────────────
ENVF="$(env_file)"
[ -f "$ENVF" ] || fail "missing $ENVF"
[ "$(stat -c '%a' "$ENVF")" = 600 ] || fail "$ENVF must have mode 600"
say "deploy $ENV $TAG — preflight"
PROFILE_ARGS=(); [ "$ENV" = prod ] && PROFILE_ARGS=(--profile obs)
V "${PROFILE_ARGS[@]}" config -q || fail "compose config of $ENV is not valid (a \${VAR:?} is unset?)"
DOCKER_ROOT="$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || echo /var/lib/docker)"
for p in / "$DOCKER_ROOT"; do
  g="$(disk_free_gb "$p")"; [ -n "$g" ] || g=0
  [ "$g" -ge 5 ] || fail "less than 5 GB free on $p (${g} GB)"
done
say "MemAvailable $(awk '/MemAvailable/ { print int($2 / 1024) }' /proc/meminfo) MB; disk ok"
if [ "$ENV" = prod ]; then
  [ -r /dev/tty ] || fail "prod needs an interactive terminal for the confirmation"
  read -r -p "Type the environment name to deploy $TAG to production: " ANSWER </dev/tty
  [ "$ANSWER" = prod ] || fail "confirmation did not match; nothing was changed"
fi

# ── 2. prod: backup first ─────────────────────────────────────────────────────────────────────────
if [ "$ENV" = prod ]; then
  if [ "$POST_ONLY" = 1 ]; then
    say "--only post: republish calls only, no pre-deploy backup (nothing is deployed)"
  elif [ "$FIRST_INSTALL" = 1 ]; then
    [ -z "$(V ps -q postgres 2>/dev/null)" ] || fail "--first-install refused: postgres already exists in vijor-prod"
    say "first install: no pre-deploy backup (no data yet)"
  else
    say "pre-deploy backup (ops backup)"
    V run --rm --no-deps ops backup </dev/null || fail "pre-deploy backup failed; nothing was deployed"
  fi
fi

# ── 3. selection ──────────────────────────────────────────────────────────────────────────────────
selected() { # selected <group> <component>
  local g="$1" c="$2" x
  if [ -n "$ONLY" ]; then
    local hit=0; for x in ${ONLY//,/ }; do { [ "$x" = "$c" ] || [ "$x" = "$g" ]; } && hit=1; done
    [ "$hit" = 1 ] || return 1
  fi
  for x in ${SKIP//,/ }; do { [ "$x" = "$c" ] || [ "$x" = "$g" ]; } && return 1; done
  return 0
}
# Components deliberately left out of this environment (generic; empty by default since Phase 8). The knob
# ABSENT_COMPONENTS (space- or comma-separated first-party names) is honoured by the deploy, the Prometheus targets,
# the A7 matcher and Kuma; an unknown name stops the run.
ABSENT="${ABSENT_COMPONENTS:-}"; ABSENT="${ABSENT//,/ }"
for x in $ABSENT; do in_list "$x" $FIRST_PARTY || fail "ABSENT_COMPONENTS: unknown component '$x'"; done
ABSENT="$(echo $ABSENT)"
TAGS_FILE="$STATE_DIR/$ENV.tags"
PREV_FILE="$STATE_DIR/$ENV.tags.prev"
kv_set "$TAGS_FILE" ABSENT_COMPONENTS "$ABSENT"
REGISTRY="$(kv_get "$ENVF" VIJOR_REGISTRY)"
IS_REGISTRY=0; case "$REGISTRY" in */*|*.*) IS_REGISTRY=1 ;; esac

FAILED=0
DEPLOYED=""

deploy_one() { # deploy_one <group> <component>
  local g="$1" c="$2" start secs prev new var s
  start=$(date +%s)
  if in_list "$c" $ONE_SHOTS; then
    if [ "$c" = obs-config ]; then kv_set "$TAGS_FILE" TAG_OPS "$(current_tag ops)"; fi
    say "$c: one-shot"
    if VC "$c" run --rm --no-deps "$c" </dev/null; then summary_add "$c" "-" "-" "done" "$(( $(date +%s) - start ))"; return 0; fi
    summary_add "$c" "-" "-" "FAILED" "$(( $(date +%s) - start ))" "one-shot exited non-zero"; return 1
  fi
  if ! in_list "$c" $FIRST_PARTY; then   # third-party infra: pinned by digest, no tag
    say "$c: up"
    VC "$c" up -d --no-deps "$c" </dev/null || { summary_add "$c" "-" "-" "FAILED" "0" "up failed"; return 1; }
    if wait_healthy "$c" "$(timeout_for "$c")"; then summary_add "$c" "pinned" "pinned" "healthy" "$(( $(date +%s) - start ))"; return 0; fi
    summary_add "$c" "pinned" "pinned" "FAILED" "$(( $(date +%s) - start ))"; return 1
  fi
  var="$(tag_var "$c")"
  prev="$(current_tag "$c")"
  new="$(tag_for "$c" "$TAG")"
  kv_set "$PREV_FILE" "$var" "$prev"
  kv_set "$TAGS_FILE" "$var" "$new"
  say "$c: $prev → $new"
  if [ "$IS_REGISTRY" = 1 ]; then VC "$c" pull "$c" </dev/null || say "$c: pull failed (continuing with the local image if present)"; fi
  local ok=1
  VC "$c" up -d --no-deps "$c" </dev/null || ok=0
  [ "$ok" = 1 ] && { wait_healthy "$c" "$(timeout_for "$c")" || ok=0; }
  if [ "$ok" = 1 ] && in_list "$c" $LAG_WAIT; then wait_lag_zero "$c" "${LAG_TIMEOUT:-600}" || ok=0; fi
  secs=$(( $(date +%s) - start ))
  if [ "$ok" = 1 ]; then summary_add "$c" "$prev" "$new" "healthy" "$secs"; DEPLOYED="$DEPLOYED $c"; return 0; fi
  # automatic rollback of this component (F1 step 3)
  if [ "$prev" = none ] || [ "$prev" = "$new" ]; then
    summary_add "$c" "$prev" "$new" "FAILED" "$secs" "no previous tag to roll back to"
    return 1
  fi
  say "$c: rolling back to $prev"
  kv_set "$TAGS_FILE" "$var" "$prev"
  VC "$c" up -d --no-deps "$c" </dev/null || true
  if wait_healthy "$c" "$(timeout_for "$c")"; then s="healthy"; else s="FAILED"; fi
  summary_add "$c" "$prev" "$new" "$s" "$(( $(date +%s) - start ))" "rolled back"
  return 1
}

post_call() { # post_call <svc> <path>
  if [ "$ENV" = rehearsal ]; then summary_add "$1:post" "-" "-" "skipped" "0" "no Keycloak in the rehearsal"; return 0; fi
  say "post: $1 POST $2"
  if V run --rm --no-deps ops admin "$1" POST "$2" </dev/null; then summary_add "$1:post" "-" "-" "done" "0" "$2"; return 0; fi
  summary_add "$1:post" "-" "-" "FAILED" "0" "$2"; return 1
}

# ── 4. run the order ──────────────────────────────────────────────────────────────────────────────
while read -r G C; do
  [ "$FAILED" = 1 ] && break
  if [ "$G" = post ]; then
    svc="${C%%:*}"
    case "$C" in
      catalogo:republish) { [ "$POST_ONLY" = 1 ] || in_list catalogo $DEPLOYED; } && { post_call catalogo /api/v1/admin/republish || FAILED=1; } ;;
      mesa:extra-visits-republish) { [ "$POST_ONLY" = 1 ] || in_list mesa $DEPLOYED; } && { post_call mesa /api/v1/admin/extra-visits/republish || FAILED=1; } ;;
      clientes:republish) [ "$REPUB_CLIENTES" = 1 ] && { post_call clientes /api/v1/admin/republish || FAILED=1; } ;;
    esac
    continue
  fi
  selected "$G" "$C" || continue
  if [ "$G" = obs ] && [ "$ENV" != prod ]; then continue; fi          # obs: production overlay only (D24)
  if in_list "$C" $ABSENT; then
    say "WARNING: $C left absent (ABSENT_COMPONENTS)"
    summary_add "$C" "-" "-" "absent" "0" "ABSENT_COMPONENTS"
    continue
  fi
  deploy_one "$G" "$C" || FAILED=1
done < <(order_lines)

# ── 5. observability follows the deployed set (M11) ──────────────────────────────────────────────
if [ "$ENV" = prod ] && [ "$FAILED" = 0 ] && [ -n "$(V --profile obs ps -q --status running prometheus 2>/dev/null)" ]; then
  say "obs: re-render obs-config (ABSENT_COMPONENTS='$ABSENT') and reload Prometheus/Alertmanager"
  if V --profile obs run --rm --no-deps obs-config </dev/null && V --profile obs kill -s SIGHUP prometheus alertmanager </dev/null; then
    summary_add "obs-config" "-" "-" "reloaded" "0" "SIGHUP prometheus alertmanager"
  else
    summary_add "obs-config" "-" "-" "FAILED" "0" "re-render or reload failed"; FAILED=1
  fi
fi

summary_print
if [ "$FAILED" = 1 ]; then say "deploy $ENV $TAG: FAILED (see the table; a failed component was rolled back when it had a previous tag)"; exit 1; fi
say "deploy $ENV $TAG: OK"
exit 0
