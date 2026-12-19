#!/usr/bin/env bash
# Lint, typecheck and tests per folder against throwaway Postgres, NATS, Redis and Gotenberg containers.
#   DIRS="services/ventas apps/erp" bash tools/dev/test-dirs.sh > /tmp/test.log 2>&1
# Ends with "fin". Lint does not auto-fix: run `pnpm exec eslint --fix <files>` yourself when it reports import order. Known environment failures: ventas 11 (S3), facturacion 20.
cd "$(dirname "$0")/../.." || exit 1
docker rm -f ci-pg ci-nats ci-redis ci-gotenberg >/dev/null 2>&1
docker run -d --name ci-pg -p 127.0.0.1:5432:5432 -e POSTGRES_USER=vijor_admin -e POSTGRES_PASSWORD=ci \
  -v "$PWD/infra/postgres/init:/docker-entrypoint-initdb.d:ro" postgres:16-alpine >/dev/null || { echo "ABORT: ci-pg did not start (port 5432 taken?)"; exit 2; }
docker run -d --name ci-nats -p 127.0.0.1:4222:4222 nats:2.11-alpine --jetstream >/dev/null || { echo "ABORT: ci-nats did not start (port 4222 taken?)"; exit 2; }
docker run -d --name ci-redis -p 127.0.0.1:6379:6379 redis:7-alpine >/dev/null || { echo "ABORT: ci-redis did not start (port 6379 taken?)"; exit 2; }
docker run -d --name ci-gotenberg -p 127.0.0.1:3005:3000 gotenberg/gotenberg:8.40.0 >/dev/null || { echo "ABORT: ci-gotenberg did not start (port 3005 taken?)"; exit 2; }
for i in $(seq 1 60); do docker exec ci-pg pg_isready -U vijor_admin >/dev/null 2>&1 && docker exec ci-pg psql -U vijor_admin -lqt | grep -q vijor_mesa && break; sleep 2; done
sleep 3
source ~/.nvm/nvm.sh
command -v pnpm >/dev/null || { echo "ABORT: pnpm not on PATH (corepack enable)"; exit 2; }
pnpm --filter @vijor/events build >/dev/null 2>&1 || { echo "ABORT: @vijor/events build failed"; exit 2; }
pnpm --filter @vijor/service-kit build >/dev/null 2>&1 || { echo "ABORT: @vijor/service-kit build failed"; exit 2; }
for d in ${DIRS:-packages/events services/mesa services/notificaciones apps/tecnico apps/erp}; do
  echo "=== $d"
  (cd "$d" || exit
   pnpm lint >/tmp/l.log 2>&1 && echo lint-ok || grep -E "error|✖" /tmp/l.log | head -8
   pnpm typecheck >/tmp/t.log 2>&1 && echo typecheck-ok || grep -E "error" /tmp/t.log | head -8
   PG_ADMIN_USER=vijor_admin PG_ADMIN_PASSWORD=ci NATS_URL=nats://localhost:4222 REDIS_URL=redis://localhost:6379 AUTH_DISABLED=true ENV_NAME=test GOTENBERG_URL=http://localhost:3005 \
     timeout 1500 pnpm test >/tmp/it.log 2>&1
   grep -E "Test Files|Tests " /tmp/it.log | head -3
   grep -E "FAIL|AssertionError" /tmp/it.log | sort -u | head -14
   grep -oE "\"message\":\"[^\"]{0,100}" /tmp/it.log | sort | uniq -c | sort -rn | head -3)
done
docker rm -f ci-pg ci-nats ci-redis ci-gotenberg >/dev/null 2>&1
echo fin
