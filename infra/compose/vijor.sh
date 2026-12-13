#!/usr/bin/env bash
# vijor.sh <staging|prod|rehearsal> <docker compose args…>          (CONTRACT §7.1, D3, D4, D5, D30)
#
# Pins the compose files, the project (by the overlay's `name:`) and the env files of one environment:
#   docker compose -f stack.yml -f <staging|production|rehearsal>.yml -f topology-<t1|t2>.yml
#                  --env-file .env.<staging|production|rehearsal> [--env-file state/<env>.tags] <args…>
# Guards:
#   - the env file must exist with mode 600;
#   - its ENV_NAME must match the environment (rehearsal runs with ENV_NAME=staging, D32);
#   - for staging/prod, anything but `config` is refused unless /etc/vijor-host names that environment
#     (the dev server has no such file, so nothing can be started there by mistake);
#   - the topology overlay comes from TOPOLOGY (T1|T2) in the env file;
#   - except for `config`, NATS_PASSWORD must start with a letter and be alphanumeric (≥ 16): nats.prod.conf
#     expands it unquoted, and a bare hex value such as 3e45ab… is parsed as a number and NATS refuses to start.
# docker compose runs with a clean environment (only PATH, HOME and DOCKER_*), so the env files are the only
# source of values: a variable exported in the caller's shell never overrides them.
# VIJOR_ENV_FILE=<path> replaces the env file (same mode rule) — used by checks with a filled copy under /tmp.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
die() { echo "vijor.sh: $*" >&2; exit 2; }

[ $# -ge 1 ] || die "usage: vijor.sh <staging|prod|rehearsal> <docker compose args…>"
ENV="$1"; shift
case "$ENV" in
  staging)   OVERLAY=staging.yml;    ENVFILE_DEFAULT="$DIR/.env.staging";    WANT_ENV_NAME=staging ;;
  prod)      OVERLAY=production.yml; ENVFILE_DEFAULT="$DIR/.env.production"; WANT_ENV_NAME=prod ;;
  rehearsal) OVERLAY=rehearsal.yml;  ENVFILE_DEFAULT="$DIR/.env.rehearsal";  WANT_ENV_NAME=staging ;;
  *) die "unknown environment '$ENV' (staging | prod | rehearsal)" ;;
esac

# the compose subcommand = first argument that is not a global option (or the value of one)
SUB=""
skip=0
for a in "$@"; do
  if [ "$skip" = 1 ]; then skip=0; continue; fi
  case "$a" in
    --profile|-p|--project-name|--env-file|-f|--file|--project-directory|--ansi|--progress|--parallel) skip=1 ;;
    -*) ;;
    *) SUB="$a"; break ;;
  esac
done
[ -n "$SUB" ] || die "no docker compose command given"

if [ "$ENV" != rehearsal ] && [ "$SUB" != config ]; then
  if ! { [ -r /etc/vijor-host ] && grep -qx "$ENV" /etc/vijor-host; }; then
    die "refused: /etc/vijor-host does not name '$ENV' on this host (only 'config' is allowed here). See docs/runbooks/deploy.md."
  fi
fi

ENVFILE="${VIJOR_ENV_FILE:-$ENVFILE_DEFAULT}"
[ -f "$ENVFILE" ] || die "missing env file $ENVFILE (copy $(basename "$ENVFILE_DEFAULT").example, fill it, chmod 600)"
MODE="$(stat -c '%a' "$ENVFILE")"
[ "$MODE" = 600 ] || die "refused: $ENVFILE has mode $MODE (must be 600)"

envval() { # last KEY=value of the env file, quotes stripped (never printed for secrets)
  grep -E "^[[:space:]]*$1=" "$ENVFILE" | tail -1 | sed -E "s/^[[:space:]]*$1=//; s/^\"(.*)\"\$/\\1/; s/^'(.*)'\$/\\1/; s/[[:space:]]+#.*\$//"
}

GOT_ENV_NAME="$(envval ENV_NAME)"
[ "$GOT_ENV_NAME" = "$WANT_ENV_NAME" ] || die "refused: ENV_NAME in $ENVFILE is '$GOT_ENV_NAME', expected '$WANT_ENV_NAME' for $ENV"

if [ "$SUB" != config ]; then
  [[ "$(envval NATS_PASSWORD)" =~ ^[A-Za-z][A-Za-z0-9]{15,}$ ]]     || die "refused: NATS_PASSWORD in $ENVFILE must start with a letter, alphanumeric, ≥ 16 chars (e.g. n\$(openssl rand -hex 32))"
fi

TOPOLOGY="$(envval TOPOLOGY)"
case "${TOPOLOGY:-T1}" in
  T1) TOPO=topology-t1.yml ;;
  T2) TOPO=topology-t2.yml ;;
  T3) TOPO=topology-t3.yml ;;
  *) die "TOPOLOGY must be T1, T2 or T3 (got '$TOPOLOGY')" ;;
esac

ARGS=(-f "$DIR/stack.yml" -f "$DIR/$OVERLAY" -f "$DIR/$TOPO" --env-file "$ENVFILE")
TAGS="$DIR/state/$ENV.tags"
if [ -f "$TAGS" ]; then ARGS+=(--env-file "$TAGS"); fi

CLEAN=(PATH="$PATH" HOME="${HOME:-/tmp}")
for v in DOCKER_HOST DOCKER_CONFIG DOCKER_CONTEXT DOCKER_CERT_PATH DOCKER_TLS_VERIFY; do
  if [ -n "${!v:-}" ]; then CLEAN+=("$v=${!v}"); fi
done
exec env -i "${CLEAN[@]}" docker compose "${ARGS[@]}" "$@"
