#!/usr/bin/env bash
# Test dependencies of the integration suites, as throwaway containers: NATS (JetStream), Garage (S3, buckets + the
# test key) and Gotenberg, on the ports the tests default to (4222, 3900, 3005). Used by .github/workflows/ci.yml and
# by a local CI replica. NET=container:<name> joins another container's network namespace instead of publishing ports.
# Test-only credentials: they never leave the CI runner.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
: "${S3_ACCESS_KEY:=GK0123456789abcdef01234567}"
: "${S3_SECRET_KEY:=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef}"
RPC=fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210
ADMIN=ci-garage-admin-token
if [ -n "${NET:-}" ]; then net=(--network "$NET"); pnats=(); pgar=(); pgot=(); else
  net=(); pnats=(-p 4222:4222 -p 8222:8222); pgar=(-p 3900:3900 -p 3903:3903); pgot=(-p 3005:3005); fi
docker rm -f ci-nats ci-garage ci-gotenberg >/dev/null 2>&1 || true
docker run -d --name ci-nats "${net[@]}" "${pnats[@]}" nats:2.11-alpine --jetstream --http_port=8222 >/dev/null
docker run -d --name ci-garage "${net[@]}" "${pgar[@]}" -e GARAGE_RPC_SECRET=$RPC -e GARAGE_ADMIN_TOKEN=$ADMIN \
  -v "$ROOT/infra/garage/garage.toml:/etc/garage.toml:ro" dxflrs/garage:v2.1.0 >/dev/null
docker run -d --name ci-gotenberg "${net[@]}" "${pgot[@]}" gotenberg/gotenberg:8.40.0 gotenberg --api-port=3005 >/dev/null
# garage-init (same script as the stack), from a node container in the same namespace as garage
docker run --rm --network "${NET:-container:ci-garage}" -v "$ROOT/infra/garage/init.mjs:/init.mjs:ro" \
  -e GARAGE_ADMIN_URL=http://127.0.0.1:3903 -e GARAGE_ADMIN_TOKEN=$ADMIN -e S3_ACCESS_KEY="$S3_ACCESS_KEY" \
  -e S3_SECRET_KEY="$S3_SECRET_KEY" -e S3_BUCKETS=contratos,facturas,reportes,fotos,firmas,respaldos \
  -e GARAGE_CAPACITY_BYTES=1073741824 node:22-alpine node /init.mjs
for i in $(seq 1 60); do
  docker run --rm --network "${NET:-container:ci-gotenberg}" curlimages/curl:8.11.1 -fsS http://127.0.0.1:3005/health >/dev/null 2>&1 && break; sleep 2
done
echo "test deps up: nats :4222, garage :3900, gotenberg :3005"
