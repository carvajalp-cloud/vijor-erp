#!/bin/sh
# Creates the JetStream streams (ADR-0003; manifest in streams.json). Idempotent: existing
# streams are left alone. Runs in natsio/nats-box (has the `nats` CLI; no jq needed).
set -eu
NATS_URL="${NATS_URL:-nats://nats:4222}"
MAX_AGE="${STREAM_MAX_AGE:-720h}"
MAX_BYTES="${STREAM_MAX_BYTES:-2GB}"

# Phase 7 (D29): staging/prod NATS requires a user; dev has no auth and no NATS_USER (behaviour unchanged).
# (Values are hex, never echoed; word splitting of $AUTH is intended.)
AUTH=""
if [ -n "${NATS_USER:-}" ]; then
  AUTH="--user ${NATS_USER} --password ${NATS_PASSWORD:-}"
fi

echo "nats-init: waiting for $NATS_URL"
i=0
until nats --server "$NATS_URL" $AUTH server check connection >/dev/null 2>&1; do
  i=$((i+1)); [ "$i" -gt 60 ] && { echo "nats-init: NATS not reachable"; exit 1; }; sleep 1
done

add_stream() { # name subjects max_age
  if nats --server "$NATS_URL" $AUTH stream info "$1" >/dev/null 2>&1; then
    echo "nats-init: stream $1 exists"
  else
    nats --server "$NATS_URL" $AUTH stream add "$1" --subjects "$2" --storage file --retention limits --replicas 1 \
      --max-age "$3" --max-bytes "$MAX_BYTES" --dupe-window 2m --discard old --defaults >/dev/null
    echo "nats-init: created stream $1 ($2)"
  fi
}

# Phase 8 (ADR-0016): the integraciones stream replaces the retired monitoring stream; this script never deletes a
# stream (infra/deploy/retire-monitoreo.sh deletes the old one).
for m in catalogo ventas clientes mesa integraciones notificaciones facturacion contabilidad mercadeo reportes; do
  add_stream "VIJOR_$(echo "$m" | tr '[:lower:]' '[:upper:]')" "$m.>" "$MAX_AGE"
done
add_stream VIJOR_DLQ "dlq.>" 2160h
echo "nats-init: done"
