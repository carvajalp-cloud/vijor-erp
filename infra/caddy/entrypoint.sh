#!/bin/sh
# vijor/edge entrypoint (CONTRACT §8.1): fail closed on an incomplete environment, derive SITE_SCHEME from
# CADDY_MODE (so mode and scheme can never disagree), normalize the admin allow-list, then exec the command
# (default: caddy run). Prints names only, never values of secrets (this image holds none).
set -eu

case "${CADDY_MODE:-}" in
  tls)
    want="https://"
    if [ -z "${ACME_EMAIL:-}" ]; then echo "vijor-edge: CADDY_MODE=tls needs ACME_EMAIL" >&2; exit 64; fi
    ;;
  internal) want="https://" ;;
  behind_host) want="http://" ;;
  *) echo "vijor-edge: CADDY_MODE must be tls, behind_host or internal (got '${CADDY_MODE:-}')" >&2; exit 64 ;;
esac

if [ -z "${SITE_SCHEME:-}" ]; then
  SITE_SCHEME="$want"
elif [ "$SITE_SCHEME" != "$want" ]; then
  echo "vijor-edge: SITE_SCHEME must be $want with CADDY_MODE=$CADDY_MODE (or unset)" >&2
  exit 64
fi

if [ -z "${APEX:-}" ]; then echo "vijor-edge: APEX is required (e.g. vijornetworks.com)" >&2; exit 64; fi

# Empty allow-list = nobody: TEST-NET-1 host address keeps the client_ip matcher valid and matches no real client.
ADMIN_ALLOW_CIDRS="$(printf '%s' "${ADMIN_ALLOW_CIDRS:-}" | tr ',' ' ')"
if [ -z "$(printf '%s' "$ADMIN_ALLOW_CIDRS" | tr -d ' ')" ]; then ADMIN_ALLOW_CIDRS="192.0.2.255/32"; fi

: "${TECNICO_MAX_BODY:=12MB}"

export SITE_SCHEME ADMIN_ALLOW_CIDRS TECNICO_MAX_BODY
exec "$@"
