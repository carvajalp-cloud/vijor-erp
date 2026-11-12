#!/usr/bin/env bash
# Phase 8 integration gate A (WORKPACKAGES "Integration gate", critique M1) — needs no Docker.
# Run detached under the build lock, written and launched in the same `wsl … bash -s` call (WSL wipes /tmp on restart):
#   mkdir -p -m 700 /home/pablo/vijor-erp/.runs
#   nohup setsid flock -o -w 3600 /tmp/vijor-build.lock bash tools/e2e/gates/run-p8-gate-a.sh \
#     > /home/pablo/vijor-erp/.runs/run-p8-gate-a-<n>.log 2>&1 < /dev/null &
# Ends with "RESULT fail=<0|1> docker=<0|1>" and exits with fail.
set -uo pipefail
. ~/.nvm/nvm.sh >/dev/null
cd ~/vijor-erp || exit 2
DOCKER=0; command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 && DOCKER=1
step() { echo; echo "=== $* ==="; }
fail=0; run() { step "$*"; "$@" || { echo "FAILED: $*"; fail=1; }; }
mkdir -p -m 700 .runs

run corepack pnpm install --frozen-lockfile
run corepack pnpm turbo run build --concurrency=2
run corepack pnpm turbo run typecheck lint --concurrency=2
for s in mesa integraciones facturacion reportes clientes contabilidad mercadeo; do
  run corepack pnpm --filter @vijor/$s exec vitest run src/domain --coverage
done
run corepack pnpm --filter @vijor/ops exec vitest run src/domain --coverage
# unit only (int tests need Docker and run in gate B); packages without vitest are skipped and listed
for d in packages/* services/* apps/* tools/ops; do
  [ -f "$d/package.json" ] && [ -d "$d/src" ] || continue
  if ! grep -q '"vitest"' "$d/package.json"; then echo "skip $d (no vitest)"; continue; fi
  run bash -c "cd '$d' && corepack pnpm exec vitest run src --passWithNoTests --exclude '**/*.int.test.ts'"
done

step "static: monitoreo leftovers (tracked + untracked, .gitignore honoured)"
if git grep --untracked -n -I -E 'services/monitoreo|monitoreo\.[a-z_]+\.[a-z_]+|MONITOREO_URL|RMM_MODE|RMM_WEBHOOK_SECRET|/monitoreo/v1|VIJOR_MONITOREO|vijor_monitoreo|PG_PASS_MONITOREO|dlq\.monitoreo|E2E_MONITOREO_DOWN' -- . \
  ':!docs/phase-[0-8]-plan.md' ':!docs/amendment-a1-plan.md' ':!docs/phase-0-proposal.md' ':!docs/reports/**' \
  ':!docs/adr/ADR-00[01]*' ':!infra/deploy/retire-monitoreo.sh' ':!infra/deploy/README.md' ':!docs/runbooks/deploy.md' \
  ':!docs/events-catalog.md' ':!docs/data-model.md' ':!packages/events/README.md' ':!CLAUDE.md' ':!tools/demo/phase8.mjs' \
  ':!tools/e2e/gates/**'; then   # the gate scripts contain the pattern itself
  echo "FAILED: leftovers above"; fail=1; else echo "ok: none"; fi

step "static: portal host has no api_route"
n=$(awk '/portal\.vijor\.test/,/^}/' infra/caddy/Caddyfile.dev | grep -c api_route || true)
if [ "$n" = 0 ]; then echo ok; else echo "FAILED: $n api_route in the portal host"; fail=1; fi

step "static: prod webhook route"
if grep -q '/integraciones/v1/webhooks/netops' infra/caddy/prod/Caddyfile && ! grep -q '/monitoreo/v1/webhooks' infra/caddy/prod/Caddyfile; then echo ok; else echo "FAILED: prod Caddyfile webhook routes"; fail=1; fi

step "dockerfiles idempotent (two generations, same hashes)"
node tools/docker/gen-dockerfiles.mjs >/dev/null && sha256sum services/*/Dockerfile apps/*/Dockerfile > .runs/df-a.sha \
  && node tools/docker/gen-dockerfiles.mjs >/dev/null && sha256sum services/*/Dockerfile apps/*/Dockerfile > .runs/df-b.sha \
  && cmp -s .runs/df-a.sha .runs/df-b.sha && ! grep -q monitoreo .runs/df-b.sha && echo ok || { echo "FAILED: dockerfiles"; fail=1; }

step "migrations present"
for s in integraciones mesa reportes; do ls services/$s/drizzle/*.sql >/dev/null 2>&1 || { echo "FAILED: $s migration"; fail=1; }; done
echo "integraciones: $(ls services/integraciones/drizzle/*.sql 2>/dev/null | wc -l) migration(s)"

step "flags list in demos == flags.ts"
node tools/demo/phase8.mjs --self-check-locks || fail=1

step "ops secret-scan (as in the CI compose job)"
node tools/ops/dist/cli.js secret-scan || { echo "FAILED: secret-scan"; fail=1; }

step "demos and scripts parse"
for f in tools/demo/*.mjs; do node --check "$f" || { echo "FAILED: $f"; fail=1; }; done
for f in tools/e2e/run-e2e.sh tools/e2e/gates/*.sh infra/deploy/retire-monitoreo.sh; do bash -n "$f" || { echo "FAILED: $f"; fail=1; }; done

[ "$DOCKER" = 1 ] || echo "WAIT_DOCKER: gate B (stack, retirement, services, integration tests, e2e, demos) needs Docker"
echo; echo "RESULT fail=$fail docker=$DOCKER"; exit $fail
