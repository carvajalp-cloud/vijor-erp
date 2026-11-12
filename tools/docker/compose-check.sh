#!/usr/bin/env bash
# `pnpm compose:check` — validates the staging/production compose files without starting anything (CONTRACT §7.5,
# §20 steps 2–3): for staging and production in both topologies (T1, T2) `docker compose … config -q` with a filled
# copy of the example env (ops env-fill: dummy values for empty keys, written under /tmp, mode 600, removed at the
# end), `ops compose-check` (R1–R18) on the JSON rendered with the obs profile, the rehearsal config, `ops env-check`
# of the three templates (production with the prod boot policy, B4), and the vijor.sh guard (staging `up -d` must be
# refused on a host without /etc/vijor-host). Read-only for the dev stack; needs tools/ops built (dist/cli.js).
# Exit 0 = everything valid, 1 = a check failed, 2 = precondition missing. `--skip-env` leaves out the env-check part.
export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || exit 2
OPS="node tools/ops/dist/cli.js"
[ -f tools/ops/dist/cli.js ] || { echo "tools/ops is not built: corepack pnpm turbo run build --filter=@vijor/ops" >&2; exit 2; }
docker compose version >/dev/null 2>&1 || { echo "docker compose is not available" >&2; exit 2; }

FAIL=0
ok() { echo "  ✔ $*"; }
bad() { echo "  ✘ $*"; FAIL=1; }
T=$(mktemp -d /tmp/vijor-p7-env.XXXXXX); chmod 700 "$T"
trap 'rm -rf "$T"' EXIT

# T2 values of the topology-dependent keys (README of infra/compose): the templates carry T1.
to_t2() {
  sed -i -E 's/^TOPOLOGY=.*/TOPOLOGY=T2/; s/^CADDY_MODE=.*/CADDY_MODE=behind_host/; s#^SITE_SCHEME=.*#SITE_SCHEME=http://#;
    s/^EDGE_HTTP_PUBLISH=.*/EDGE_HTTP_PUBLISH=127.0.0.1:8088:8088/; s/^EDGE_HTTPS_PUBLISH=.*/EDGE_HTTPS_PUBLISH=/' "$1"
}

SKIP_ENV=0; [ "${1:-}" = "--skip-env" ] && SKIP_ENV=1   # demo:phase7 runs env-check in its own step 2
[ $SKIP_ENV = 1 ] || echo "== env templates (ops env-check)"
for e in staging production rehearsal; do
  [ $SKIP_ENV = 1 ] && break
  overlay="infra/compose/$e.yml"; extra=()
  [ "$e" = production ] && extra=(--env prod)
  out=$($OPS env-check infra/compose/stack.yml "$overlay" --template "infra/compose/.env.$e.example" "${extra[@]}" 2>&1); rc=$?
  echo "$out" | sed 's/^/    /'
  [ $rc = 0 ] && ok "env-check $e: 0 errors" || bad "env-check $e (exit $rc)"
  if [ "$e" = production ]; then
    echo "$out" | grep -q 'netops_simulated' && ok "prod boot policy: netops_simulated warning printed (integraciones simulated until NetOps is real)" \
      || bad "prod boot policy: netops_simulated warning missing"
  fi
done

echo "== compose config + compose-check (R1–R18)"
for e in staging production; do
  envname=$([ "$e" = production ] && echo prod || echo staging)
  for t in t1 t2; do
    f="$T/.env.$e.$t"
    ( umask 077; $OPS env-fill "infra/compose/.env.$e.example" > "$f" ) || { bad "env-fill $e"; continue; }
    chmod 600 "$f"
    [ "$t" = t2 ] && to_t2 "$f"
    F=(-f infra/compose/stack.yml -f "infra/compose/$e.yml" -f "infra/compose/topology-$t.yml" --env-file "$f")
    if docker compose "${F[@]}" config -q </dev/null 2>"$T/err"; then ok "$e ${t^^}: config valid"; else bad "$e ${t^^}: config — $(head -3 "$T/err")"; fi
    if docker compose "${F[@]}" --profile obs config --format json </dev/null > "$T/$e-$t.json" 2>"$T/err"; then
      out=$($OPS compose-check "$T/$e-$t.json" --env "$envname" --topology "${t^^}" 2>&1); rc=$?
      echo "$out" | sed 's/^/    /'
      [ $rc = 0 ] && ok "$e ${t^^}: compose-check 0 findings" || bad "$e ${t^^}: compose-check (exit $rc)"
    else
      bad "$e ${t^^}: config --format json — $(head -3 "$T/err")"
    fi
  done
done
f="$T/.env.rehearsal"
( umask 077; $OPS env-fill infra/compose/.env.rehearsal.example > "$f" ) && chmod 600 "$f"
if docker compose -f infra/compose/stack.yml -f infra/compose/rehearsal.yml -f infra/compose/topology-t1.yml --env-file "$f" config -q </dev/null 2>"$T/err"; then
  ok "rehearsal: config valid"
else
  bad "rehearsal: config — $(head -3 "$T/err")"
fi

echo "== vijor.sh guard (no /etc/vijor-host on this host)"
if [ -e /etc/vijor-host ]; then
  echo "  SKIPPED: /etc/vijor-host exists on this host (a staging/prod host): the guard is not exercised here"
else
  before=$(docker ps -q --filter label=com.docker.compose.project=vijor-staging | wc -l)
  cp "$T/.env.staging.t1" "$T/guard.env"; chmod 600 "$T/guard.env"
  if VIJOR_ENV_FILE="$T/guard.env" bash infra/compose/vijor.sh staging up -d </dev/null >"$T/guard.out" 2>&1; then
    bad "vijor.sh staging up -d was NOT refused"
  else
    ok "vijor.sh staging up -d refused: $(grep -m1 -v '^$' "$T/guard.out")"
  fi
  after=$(docker ps -aq --filter label=com.docker.compose.project=vijor-staging | wc -l)
  [ "$after" = 0 ] && [ "$before" = 0 ] && ok "no vijor-staging container exists" || bad "vijor-staging containers: $after"
fi

[ $FAIL = 0 ] && echo "compose:check OK" || echo "compose:check FAILED"
exit $FAIL
