#!/usr/bin/env bash
# Builds the production images one at a time with the legacy builder (CONTRACT §6, WORKPACKAGES WP-P7-TOOLING step 2).
#
#   bash tools/docker/build-images.sh [--tag p7] [--variant rehearsal|staging|prod] [--allow-test-keys] [name …]
#
# Default names (this order): catalogo ventas clientes mesa integraciones notificaciones facturacion contabilidad mercadeo
# reportes ops keycloak edge web erp portal tecnico. Tags: vijor/<name>:<tag> and vijor/<name>:<tag>-<git describe>.
# web inlines NEXT_PUBLIC_* at build time, so it is built per environment:
#   --variant rehearsal (default)  vijor/web:p7-rehearsal  (Cloudflare test site key, https://rehearsal.vijor.test)
#   --variant staging|prod         vijor/web:<tag>-<variant> from the exported NEXT_PUBLIC_SITE_URL, NEXT_PUBLIC_WHATSAPP,
#                                  NEXT_PUBLIC_TURNSTILE_SITE_KEY, NEXT_PUBLIC_ATTRIBUTION_STORAGE; a Cloudflare test key
#                                  (1x…, 2x…, 3x…) is refused unless --allow-test-keys (critique M6)
# Build contexts: repository root, except edge (infra/caddy) and keycloak (infra/keycloak) — critique B2.
#
# On the shared dev server run it under the build lock (it never takes the lock itself):
#   nohup setsid flock -o -w 3600 /tmp/vijor-build.lock bash tools/docker/build-images.sh > /tmp/run-images-1.log 2>&1 &
# Preconditions: ≥ 12 GB free on the Docker root (exit 2 otherwise); MemAvailable ≥ 1800 MB before each Next build
# (that image is SKIPPED with the reason, never OOM-killed). Running Next apps (3100–3103) are stopped before the first
# Next build and restarted at the end. Continues on failure; exit 1 listing failures/skips, 0 when all built.
# No `set -e` (the summary must always print).

export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || exit 2

ALL="catalogo ventas clientes mesa integraciones notificaciones facturacion contabilidad mercadeo reportes ops keycloak edge web erp portal tecnico"
SERVICES=" catalogo ventas clientes mesa integraciones notificaciones facturacion contabilidad mercadeo reportes "
APPS=" web erp portal tecnico "
MIN_FREE_GB="${MIN_FREE_GB:-12}"
NEXT_MEM_MB="${NEXT_MEM_MB:-1800}"

TAG=p7
VARIANT=rehearsal
ALLOW_TEST_KEYS=0
NAMES=()
while [ $# -gt 0 ]; do
  case "$1" in
    --tag) TAG="$2"; shift 2 ;;
    --variant) VARIANT="$2"; shift 2 ;;
    --allow-test-keys) ALLOW_TEST_KEYS=1; shift ;;
    -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) NAMES+=("$1"); shift ;;
  esac
done
[ ${#NAMES[@]} -eq 0 ] && read -r -a NAMES <<< "$ALL"
case "$VARIANT" in rehearsal|staging|prod) ;; *) echo "--variant must be rehearsal, staging or prod" >&2; exit 2 ;; esac
for n in "${NAMES[@]}"; do
  case " $ALL " in *" $n "*) ;; *) echo "unknown image name: $n (known: $ALL)" >&2; exit 2 ;; esac
done

memavail() { awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo; }
memok() { [ "$(memavail)" -ge "$1" ]; }
step() { echo; echo "=== $* === $(date -u +%H:%M:%S) avail $(memavail)M"; }

# ---- web public values -------------------------------------------------------------------------------------------
if [ "$VARIANT" = rehearsal ]; then
  WEB_TAG="${TAG}-rehearsal"
  W_SITE="https://rehearsal.vijor.test"; W_WA="50761124242"; W_TS="1x00000000000000000000AA"; W_ATTR="local"
else
  WEB_TAG="${TAG}-${VARIANT}"
  W_SITE="${NEXT_PUBLIC_SITE_URL:-}"; W_WA="${NEXT_PUBLIC_WHATSAPP:-50765690050}"
  W_TS="${NEXT_PUBLIC_TURNSTILE_SITE_KEY:-}"; W_ATTR="${NEXT_PUBLIC_ATTRIBUTION_STORAGE:-local}"
fi
web_refusal() {
  [ "$VARIANT" = rehearsal ] && return 1
  if [ -z "$W_SITE" ] || [ -z "$W_TS" ]; then echo "export NEXT_PUBLIC_SITE_URL and NEXT_PUBLIC_TURNSTILE_SITE_KEY for --variant $VARIANT"; return 0; fi
  case "$W_TS" in
    1x*|2x*|3x*) [ "$ALLOW_TEST_KEYS" = 1 ] || { echo "NEXT_PUBLIC_TURNSTILE_SITE_KEY is a Cloudflare test key; refused for $VARIANT (use --allow-test-keys only on purpose)"; return 0; } ;;
  esac
  return 1
}

# ---- preconditions -----------------------------------------------------------------------------------------------
DOCKER_ROOT="$(docker info -f '{{.DockerRootDir}}' 2>/dev/null)"
[ -n "$DOCKER_ROOT" ] || { echo "docker is not reachable" >&2; exit 2; }
if [ -d "$DOCKER_ROOT" ]; then
  FREE_GB=$(df -Pk "$DOCKER_ROOT" | awk 'NR==2{print int($4/1048576)}')
else
  # Docker Desktop (WSL integration): the Docker root lives in Docker Desktop's own VM, not in this distro. Measure the
  # data disk from a throwaway container (its overlay sits on that disk) and, when the Windows drive that holds the
  # sparse data disk is mounted, take the smaller of the two (the VHD can only grow into the Windows free space).
  FREE_GB=$(docker run --rm --entrypoint df natsio/nats-box:latest -Pk / 2>/dev/null | awk 'NR==2{print int($4/1048576)}')
  if [ -d /mnt/c ]; then
    WIN_GB=$(df -Pk /mnt/c 2>/dev/null | awk 'NR==2{print int($4/1048576)}')
    [ -n "$WIN_GB" ] && { [ -z "$FREE_GB" ] || [ "$WIN_GB" -lt "$FREE_GB" ]; } && FREE_GB=$WIN_GB
  fi
  DOCKER_ROOT="$DOCKER_ROOT (Docker Desktop VM; Windows drive checked too)"
fi
echo "Docker root $DOCKER_ROOT: ${FREE_GB} GB free (need ≥ ${MIN_FREE_GB})"
[ "${FREE_GB:-0}" -ge "$MIN_FREE_GB" ] || { echo "PRECONDITION: less than ${MIN_FREE_GB} GB free on the Docker root" >&2; exit 2; }
DESCRIBE="$(git describe --always --dirty 2>/dev/null || echo unknown)"
echo "revision label (git describe --always --dirty): $DESCRIBE; tag $TAG; web variant $VARIANT → vijor/web:$WEB_TAG"

# ---- Next apps running on the dev server ------------------------------------------------------------------------
app_port() { case "$1" in web) echo 3100 ;; erp) echo 3101 ;; portal) echo 3102 ;; tecnico) echo 3103 ;; esac; }
STOPPED_APPS=()
stop_next_apps() {
  [ "${NEXT_APPS_STOPPED:-0}" = 1 ] && return 0
  NEXT_APPS_STOPPED=1
  for a in web erp portal tecnico; do
    p=$(app_port "$a")
    if ss -ltn "sport = :$p" 2>/dev/null | grep -q ":$p"; then
      fuser -k "$p"/tcp >/dev/null 2>&1 || { pid=$(ss -ltnp "sport = :$p" | grep -oP 'pid=\K[0-9]+' | head -1); [ -n "${pid:-}" ] && kill "$pid"; }
      STOPPED_APPS+=("$a"); echo "stopped $a ($p)"
    fi
  done
  sleep 3
}
restart_apps() {
  for a in "${STOPPED_APPS[@]}"; do
    p=$(app_port "$a")
    # fully detached: the redirections apply to the setsid process itself, so no wrapper subshell keeps this
    # script's stdout (a caller's pipe) open while `next start` runs
    # (-H 0.0.0.0: IPv4 wildcard, so Windows localhost forwarding reaches it from the Docker Desktop e2e container)
    setsid nohup bash -c 'cd "apps/$1" && exec corepack pnpm exec next start -p "$2" -H 0.0.0.0' _ "$a" "$p" > "/tmp/$a.log" 2>&1 < /dev/null &
    disown $! 2>/dev/null
    echo "restarted $a ($p)"
  done
}
trap restart_apps EXIT

# ---- build loop --------------------------------------------------------------------------------------------------
FAILED=(); SKIPPED=(); TABLE=()
for n in "${NAMES[@]}"; do
  ctx="."; file=""; args=(); tags=()
  case "$SERVICES" in *" $n "*) file="services/$n/Dockerfile" ;; esac
  case "$APPS" in *" $n "*) file="apps/$n/Dockerfile" ;; esac
  case "$n" in
    ops) file="infra/ops/Dockerfile" ;;
    edge) file="infra/caddy/Dockerfile"; ctx="infra/caddy" ;;
    keycloak) file="infra/keycloak/Dockerfile"; ctx="infra/keycloak" ;;
  esac
  if [ "$n" = web ]; then
    if reason=$(web_refusal); then step "web SKIPPED"; echo "REFUSED: $reason"; FAILED+=("web (refused: $reason)"); continue; fi
    tags=("vijor/web:$WEB_TAG")
    args=(--build-arg "NEXT_PUBLIC_SITE_URL=$W_SITE" --build-arg "NEXT_PUBLIC_WHATSAPP=$W_WA"
          --build-arg "NEXT_PUBLIC_TURNSTILE_SITE_KEY=$W_TS" --build-arg "NEXT_PUBLIC_ATTRIBUTION_STORAGE=$W_ATTR")
  else
    tags=("vijor/$n:$TAG" "vijor/$n:$TAG-$DESCRIBE")
  fi
  step "build ${tags[0]} ($file, context $ctx)"
  case "$APPS" in *" $n "*)
    stop_next_apps
    if ! memok "$NEXT_MEM_MB"; then
      echo "SKIPPED: MemAvailable $(memavail) MB < $NEXT_MEM_MB MB before a Next build"
      SKIPPED+=("$n (memory $(memavail) MB < $NEXT_MEM_MB)"); continue
    fi ;;
  esac
  t0=$(date +%s)
  targs=(); for t in "${tags[@]}"; do targs+=(-t "$t"); done
  if DOCKER_BUILDKIT=0 docker build -f "$file" "${targs[@]}" --build-arg "GIT_SHA=$DESCRIBE" "${args[@]}" "$ctx" </dev/null; then
    secs=$(( $(date +%s) - t0 ))
    # With the containerd image store `docker image inspect .Size` is the compressed content size; `docker images` shows
    # the unpacked size. Report both so the table is not mistaken for the on-disk footprint.
    size=$(docker image inspect -f '{{.Size}}' "${tags[0]}" 2>/dev/null | awk '{printf "%.0f MB", $1/1048576}')
    disk=$(docker images --format '{{.Size}}' "${tags[0]}" 2>/dev/null | head -n 1)
    size="${size} compressed / ${disk:-?} unpacked"
    echo "OK ${tags[0]} in ${secs}s, ${size}, avail $(memavail)M"
    TABLE+=("$(printf '%-28s %6ss %10s' "${tags[0]}" "$secs" "$size")")
  else
    secs=$(( $(date +%s) - t0 ))
    echo "FAILED ${tags[0]} after ${secs}s"
    FAILED+=("$n"); TABLE+=("$(printf '%-28s %6ss %10s' "${tags[0]}" "$secs" "FAILED")")
  fi
  docker image prune -f >/dev/null 2>&1
done

step "summary"
printf '%-28s %7s %10s\n' image duration size
for r in "${TABLE[@]}"; do echo "$r"; done
docker system df
[ ${#SKIPPED[@]} -gt 0 ] && echo "SKIPPED: ${SKIPPED[*]}"
if [ ${#FAILED[@]} -gt 0 ] || [ ${#SKIPPED[@]} -gt 0 ]; then
  echo "FAILED: ${FAILED[*]:-none}"; exit 1
fi
echo "all ${#NAMES[@]} image(s) built"
exit 0
