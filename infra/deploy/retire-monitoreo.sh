#!/usr/bin/env bash
# retire-monitoreo.sh — Phase 8 (ADR-0016, CONTRACT §13): retires the deleted `monitoreo` module's state.
#
#   bash infra/deploy/retire-monitoreo.sh --dev [--plan] [--export-only] [--ignore-lag] [--copied]
#   bash infra/deploy/retire-monitoreo.sh --env staging|prod --confirm <env> [--plan] [--export-only] [--copied]
#
# Steps (each idempotent and printed; a missing stream/consumer/database is reported as "already gone"):
#   0  leftovers: dev kills any `node services/monitoreo/dist/main.js` (prints the count); staging/prod refuse
#      steps 4–5 while a monitoreo container still runs
#   1  lag check: mesa-on-monitoreo, clientes-on-monitoreo, notificaciones-on-monitoreo, reportes-on-monitoreo
#      have num_pending = 0 and num_ack_pending = 0, else exit 3 (dev only: --ignore-lag prints and goes on)
#   2  backup: dev pg_dump -Fc vijor_monitoreo → <out>/monitoreo-<stamp>.dump (600); staging/prod: an `ops backup`
#      set of the last hour must exist (ops verify) and the dump is written age-encrypted only (…dump.age)
#   3  handover CSVs for Vijor NetOps (BOM, `;`): monitoreo-handover-<stamp>.csv from link_monitors (carrier data)
#      and agents-<stamp>.csv; the column lists are embedded below and checked against information_schema first
#      (a missing column stops the run, exit 5). No secrets.
#   3b copy out: without --copied the run stops here with `COPY_TO_ONEDRIVE <dir>` (exit 6); the orchestrator (dev) or
#      the owner (staging/prod) copies the files to OneDrive Proyectos\vijor-erp\retiro-monitoreo-<stamp>\ and re-runs
#      with --copied (steps 1–3 are then not repeated when the export is already in <out>)
#   4  NATS: export (<out>/dlq-monitoreo-<stamp>.jsonl, 600) and remove every VIJOR_DLQ message on dlq.monitoreo or
#      whose dead-lettered subject is monitoreo.* (counts per subject); delete consumer monitoreo-on-clientes on
#      VIJOR_CLIENTES; delete stream VIJOR_MONITOREO (its durables go with it)
#   5  Postgres: DROP DATABASE vijor_monitoreo; DROP ROLE monitoreo (only after step 2 produced its dump)
#   6  what remains for a person
# --plan prints the steps and touches nothing. --export-only runs 0–3 and exits 0 (staging/prod release order:
# docs/runbooks/deploy.md "Phase 8 release note" — the only source of that order).
# Exit: 0 ok · 1 a step failed · 2 usage/guard · 3 lag · 4 Docker missing (WAIT_DOCKER) · 5 column missing ·
# 6 stopped for the copy. Output: dev <repo>/.p8-retire/ · staging/prod /srv/vijor/backups/p8-retire/ (700; files 600).
set -uo pipefail
umask 077

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || exit 2

say() { echo "[$(date -u +%H:%M:%S)] $*"; }
die() { echo "retire-monitoreo: $*" >&2; exit "${2:-2}"; }
usage() { die "usage: retire-monitoreo.sh (--dev | --env staging|prod --confirm <env>) [--plan] [--export-only] [--ignore-lag] [--copied]"; }

MODE=""; ENV=""; CONFIRM=""; PLAN=0; EXPORT_ONLY=0; IGNORE_LAG=0; COPIED=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dev) MODE=dev; shift ;;
    --env) MODE=env; ENV="${2:-}"; shift 2 || usage ;;
    --confirm) CONFIRM="${2:-}"; shift 2 || usage ;;
    --plan) PLAN=1; shift ;;
    --export-only) EXPORT_ONLY=1; shift ;;
    --ignore-lag) IGNORE_LAG=1; shift ;;
    --copied) COPIED=1; shift ;;
    *) usage ;;
  esac
done
[ -n "$MODE" ] || usage
[ "$EXPORT_ONLY" = 1 ] && [ "$COPIED" = 1 ] && die "--export-only and --copied exclude each other"

# ── guards (before anything else, --plan included) ─────────────────────────────────────────────────
if [ "$MODE" = env ]; then
  case "$ENV" in staging|prod) ;; *) die "--env must be staging or prod" ;; esac
  [ "$IGNORE_LAG" = 0 ] || die "--ignore-lag is for the dev stack only (refused with --env $ENV)"
  { [ -r /etc/vijor-host ] && grep -qx "$ENV" /etc/vijor-host; } \
    || die "refused: /etc/vijor-host does not name '$ENV' on this host (staging/prod only run on their own host)"
  [ "$CONFIRM" = "$ENV" ] || die "refused: add --confirm $ENV (typed by a person; nothing was changed)"
  OUT="/srv/vijor/backups/p8-retire"
else
  [ -z "$CONFIRM" ] || die "--confirm is for --env only"
  OUT="$ROOT/.p8-retire"
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DURABLES="mesa-on-monitoreo clientes-on-monitoreo notificaciones-on-monitoreo reportes-on-monitoreo"
OLD_STREAM="VIJOR_MONITOREO"
OLD_DB="vijor_monitoreo"
OLD_ROLE="monitoreo"
# m5: the column lists the export needs, embedded (no `git show` on the host) and verified before the export.
LINK_TABLE="link_monitors"
LINK_COLS="account_id site_id site_name target method active carrier_name carrier_email carrier_phone circuit_id carrier_account_ref"
LINK_SELECT="account_id, site_id, site_name, target, method, active, carrier_name, carrier_email, carrier_phone, circuit_id, carrier_account_ref AS account_ref"
AGENT_TABLE="agents"
AGENT_COLS="account_id hostname os serial last_seen_at counted_for_billing retired_at"
AGENT_SELECT="account_id, hostname, os, serial, last_seen_at, counted_for_billing"

# ── --plan ─────────────────────────────────────────────────────────────────────────────────────────
if [ "$PLAN" = 1 ]; then
  where=$([ "$MODE" = dev ] && echo "dev stack (docker compose in $ROOT)" || echo "$ENV (infra/compose/vijor.sh $ENV)")
  cat <<PLAN
retire-monitoreo plan — $where — nothing is changed by --plan
  output directory: $OUT (mode 700, files 600), stamp $STAMP
  0  leftovers: $([ "$MODE" = dev ] && echo "pkill -f services/monitoreo/dist/main.js (count printed)" || echo "refuse steps 4–5 while a monitoreo container of vijor-$ENV runs")
  1  lag check of $DURABLES on $OLD_STREAM: num_pending = 0 and num_ack_pending = 0, else exit 3$([ "$IGNORE_LAG" = 1 ] && echo " (--ignore-lag: printed and ignored)")
  2  backup: $([ "$MODE" = dev ] && echo "pg_dump -Fc $OLD_DB → monitoreo-$STAMP.dump" || echo "ops backup set ≤ 1 h old (ops verify) + pg_dump -Fc $OLD_DB age-encrypted → monitoreo-$STAMP.dump.age")
  3  handover CSVs (BOM, ';'): monitoreo-handover-$STAMP.csv ← $LINK_TABLE ($LINK_COLS)
                                agents-$STAMP.csv ← $AGENT_TABLE ($AGENT_COLS; retired agents left out)
     columns checked against information_schema first (missing → exit 5)
PLAN
  if [ "$EXPORT_ONLY" = 1 ]; then echo "  --export-only: stops after step 3 (exit 0)"; exit 0; fi
  if [ "$COPIED" = 0 ]; then echo "  3b stop: COPY_TO_ONEDRIVE $OUT (exit 6) — copy, then re-run with --copied"; fi
  cat <<PLAN
  4  NATS: export + remove VIJOR_DLQ messages on dlq.monitoreo or with a monitoreo.* dead-lettered subject
     → dlq-monitoreo-$STAMP.jsonl; delete consumer monitoreo-on-clientes (VIJOR_CLIENTES); delete stream $OLD_STREAM
  5  Postgres: DROP DATABASE $OLD_DB; DROP ROLE $OLD_ROLE (only with the dump of step 2 in $OUT)
  6  print what remains for a person (env keys, Tactical RMM URL actions → Vijor NetOps)
PLAN
  exit 0
fi

# ── preconditions of a real run ───────────────────────────────────────────────────────────────────
if ! { command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; }; then
  echo "WAIT_DOCKER: retire-monitoreo needs Docker (postgres and nats containers); nothing was changed"
  exit 4
fi
command -v python3 >/dev/null 2>&1 || die "python3 is required (JSON of the nats CLI)"
mkdir -p -m 700 "$OUT" || die "cannot create $OUT"
chmod 700 "$OUT"

if [ "$MODE" = dev ]; then
  DC() { docker compose "$@"; }
else
  DC() { bash "$ROOT/infra/compose/vijor.sh" "$ENV" "$@"; }
fi
# psql as the admin role inside the postgres container (local socket); SQL from stdin, database as $1
PSQL() { DC exec -T postgres sh -c 'psql -X -q -A -t -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$1"' sh "$1"; }
# nats CLI inside a throw-away nats-box (the nats-init service: same network, same credentials); script on stdin
NATSBOX() {
  DC run --rm --no-deps -T --entrypoint sh nats-init -c \
    'AUTH=""; [ -n "${NATS_USER:-}" ] && AUTH="--user ${NATS_USER} --password ${NATS_PASSWORD:-}"; export AUTH; N() { nats --server "$NATS_URL" $AUTH "$@"; }; eval "$(cat)"'
}
db_exists() { [ "$(echo "SELECT 1 FROM pg_database WHERE datname = '$OLD_DB';" | PSQL postgres | tr -d '[:space:]')" = 1 ]; }

say "retire-monitoreo $([ "$MODE" = dev ] && echo dev || echo "$ENV") — output $OUT, stamp $STAMP"

# ── 0. leftovers ───────────────────────────────────────────────────────────────────────────────────
say "step 0: leftovers"
if [ "$MODE" = dev ]; then
  n="$(pgrep -fc 'services/monitoreo/dist/main.js' || true)"
  if [ "${n:-0}" -gt 0 ]; then pkill -f 'services/monitoreo/dist/main.js' || true; sleep 2; fi
  say "  killed $n leftover monitoreo process(es)"
else
  RUNNING="$(docker ps -q --filter "label=com.docker.compose.project=vijor-$ENV" --filter label=com.docker.compose.service=monitoreo)"
  if [ -n "$RUNNING" ]; then
    if [ "$EXPORT_ONLY" = 1 ]; then say "  monitoreo still runs (expected before the stop; export only)"
    else die "monitoreo still runs in vijor-$ENV: stop it first (docs/runbooks/deploy.md Phase 8 release note)" 1; fi
  else
    say "  no monitoreo container"
  fi
fi

# ── 1. lag check ───────────────────────────────────────────────────────────────────────────────────
lag_check() {
  say "step 1: lag check ($OLD_STREAM)"
  local raw rc
  raw="$(NATSBOX <<NATS
if ! N stream info $OLD_STREAM --json >/dev/null 2>&1; then echo "STREAM_ABSENT"; exit 0; fi
for c in $DURABLES; do
  if j=\$(N consumer info $OLD_STREAM "\$c" --json 2>/dev/null); then echo "\$c	\$(echo "\$j" | tr -d '\n')"; else echo "\$c	ABSENT"; fi
done
NATS
)"; rc=$?
  [ $rc = 0 ] || die "lag check: nats-box failed (exit $rc)" 1
  if echo "$raw" | grep -q '^STREAM_ABSENT'; then say "  stream $OLD_STREAM already gone: nothing to drain"; return 0; fi
  local verdict
  verdict="$(printf '%s\n' "$raw" | python3 -c '
import json, sys
bad = 0
for line in sys.stdin:
    line = line.rstrip("\n")
    if "\t" not in line:
        continue
    name, body = line.split("\t", 1)
    if body == "ABSENT":
        print(f"  {name}: absent"); continue
    j = json.loads(body)
    p, a = j.get("num_pending", 0), j.get("num_ack_pending", 0)
    print(f"  {name}: num_pending={p} num_ack_pending={a}")
    if p or a:
        bad += 1
print(f"LAG_BAD={bad}")
')" || die "lag check: unreadable nats output" 1
  echo "$verdict" | grep -v '^LAG_BAD='
  if ! echo "$verdict" | grep -qx 'LAG_BAD=0'; then
    if [ "$IGNORE_LAG" = 1 ]; then say "  --ignore-lag (dev): the pending counts above are ignored"
    else echo "STOP: a monitoreo consumer still has pending events (drain them first; dev only: --ignore-lag)"; exit 3; fi
  fi
}
lag_check

# ── 2–3. backup and handover ───────────────────────────────────────────────────────────────────────
latest_dump() { ls -1t "$OUT"/monitoreo-*.dump "$OUT"/monitoreo-*.dump.age 2>/dev/null | head -1; }

check_columns() { # check_columns <table> <cols…>
  local table="$1"; shift
  local have missing=""
  have=" $(echo "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '$table';" | PSQL "$OLD_DB" | tr '\n' ' ') "
  for c in "$@"; do case "$have" in *" $c "*) ;; *) missing="$missing $c" ;; esac; done
  if [ -n "$missing" ]; then echo "STOP: $table lacks the column(s):$missing (embedded list, m5)"; exit 5; fi
  say "  $table: columns ok ($*)"
}

export_csv() { # export_csv <file> <select> <table> <where>
  local f="$1" rows
  printf '\xEF\xBB\xBF' > "$f"
  echo "COPY (SELECT $2 FROM public.$3 $4 ORDER BY account_id) TO STDOUT WITH (FORMAT csv, HEADER true, DELIMITER ';');" \
    | DC exec -T postgres sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$1"' sh "$OLD_DB" >> "$f" \
    || die "export of $3 failed" 1
  chmod 600 "$f"
  rows=$(( $(wc -l < "$f") - 1 ))
  say "  $(basename "$f"): $rows row(s)"
}

backup_and_export() {
  say "step 2: backup"
  if ! db_exists; then say "  database $OLD_DB does not exist (already dropped or never deployed): nothing to back up or export"; return 0; fi
  local dump
  if [ "$MODE" = dev ]; then
    dump="$OUT/monitoreo-$STAMP.dump"
    DC exec -T postgres sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "$1"' sh "$OLD_DB" </dev/null > "$dump" || die "pg_dump failed" 1
  else
    local set_line set_id set_epoch now recips r args=()
    set_line="$(DC run --rm --no-deps -T ops verify --no-decrypt </dev/null 2>&1 | grep -m1 '^verify ' || true)"
    set_id="$(echo "$set_line" | grep -oE '[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{4}Z' | head -1)"
    [ -n "$set_id" ] || die "no complete ops backup set found: run 'ops backup' first" 1
    set_epoch="$(date -u -d "${set_id:0:10} ${set_id:11:2}:${set_id:13:2}" +%s 2>/dev/null || echo 0)"
    now="$(date -u +%s)"
    [ $(( now - set_epoch )) -le 3600 ] || die "the last ops backup set ($set_id) is older than one hour: run 'ops backup' first" 1
    say "  ops backup set $set_id (≤ 1 h old)"
    recips="$(grep -E '^[[:space:]]*BACKUP_AGE_RECIPIENTS=' "$([ "$ENV" = prod ] && echo infra/compose/.env.production || echo infra/compose/.env.staging)" | tail -1 | sed -E 's/^[^=]*=//; s/^"(.*)"$/\1/')"
    for r in ${recips//,/ }; do args+=(-r "$r"); done
    [ ${#args[@]} -gt 0 ] || die "BACKUP_AGE_RECIPIENTS is empty" 1
    dump="$OUT/monitoreo-$STAMP.dump.age"
    DC exec -T postgres sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "$1"' sh "$OLD_DB" </dev/null \
      | DC run --rm --no-deps -T --entrypoint age ops "${args[@]}" > "$dump" || die "encrypted pg_dump failed" 1
  fi
  chmod 600 "$dump"
  [ -s "$dump" ] || die "the dump $dump is empty" 1
  say "  $(basename "$dump"): $(wc -c < "$dump") bytes"

  say "step 3: handover CSVs for Vijor NetOps"
  # shellcheck disable=SC2086
  check_columns "$LINK_TABLE" $LINK_COLS
  # shellcheck disable=SC2086
  check_columns "$AGENT_TABLE" $AGENT_COLS
  export_csv "$OUT/monitoreo-handover-$STAMP.csv" "$LINK_SELECT" "$LINK_TABLE" ""
  export_csv "$OUT/agents-$STAMP.csv" "$AGENT_SELECT" "$AGENT_TABLE" "WHERE retired_at IS NULL"
}

if [ "$COPIED" = 1 ] && [ -n "$(latest_dump)" ]; then
  say "steps 2–3: export already in $OUT ($(basename "$(latest_dump)")); not repeated"
elif [ "$COPIED" = 1 ] && db_exists; then
  die "--copied but no export in $OUT: run without --copied first (the files are the only copy of the carrier data)"
else
  backup_and_export
fi

if [ "$EXPORT_ONLY" = 1 ]; then
  say "export only: done (steps 0–3). Files:"; ls -l "$OUT" | sed 's/^/  /'
  exit 0
fi

# ── 3b. copy out ───────────────────────────────────────────────────────────────────────────────────
if [ "$COPIED" = 0 ]; then
  ls -l "$OUT" | sed 's/^/  /'
  echo "COPY_TO_ONEDRIVE $OUT"
  echo "Copy the dump and the CSVs to OneDrive Proyectos\\vijor-erp\\retiro-monitoreo-$STAMP\\, then re-run with --copied."
  exit 6
fi

# ── 4. NATS ────────────────────────────────────────────────────────────────────────────────────────
say "step 4: NATS"
DLQ_FILE="$OUT/dlq-monitoreo-$STAMP.jsonl"
info="$(echo 'N stream info VIJOR_DLQ --json 2>/dev/null | tr -d "\n" || echo ABSENT' | NATSBOX)" || die "nats-box failed" 1
read -r FIRST LAST <<<"$(printf '%s' "$info" | python3 -c '
import json, sys
t = sys.stdin.read().strip()
if not t or t == "ABSENT":
    print("0 0")
else:
    s = json.loads(t).get("state", {})
    print(s.get("first_seq", 0), s.get("last_seq", 0))
')"
if [ "${LAST:-0}" -gt 0 ] && [ "${FIRST:-0}" -gt 0 ]; then
  msgs="$(NATSBOX <<NATS
s=$FIRST
while [ \$s -le $LAST ]; do
  if j=\$(N stream get VIJOR_DLQ \$s --json 2>/dev/null); then echo "\$j" | tr -d '\n'; echo; fi
  s=\$((s + 1))
done
NATS
)" || die "reading VIJOR_DLQ failed" 1
  SEQS="$(printf '%s\n' "$msgs" | DLQ_FILE="$DLQ_FILE" python3 -c '
import base64, json, os, sys
out = open(os.environ["DLQ_FILE"], "w")
os.chmod(os.environ["DLQ_FILE"], 0o600)
seqs, per = [], {}
for line in sys.stdin:
    line = line.strip()
    if not line.startswith("{"):
        continue
    m = json.loads(line)
    raw = base64.b64decode(m.get("data") or "")
    try:
        payload = json.loads(raw)
    except Exception:
        payload = None
    orig = payload.get("subject", "") if isinstance(payload, dict) else ""
    etype = ""
    if isinstance(payload, dict) and isinstance(payload.get("data"), str):
        try:
            etype = json.loads(payload["data"]).get("type", "")
        except Exception:
            etype = ""
    subj = m.get("subject", "")
    if subj == "dlq.monitoreo" or str(orig).startswith("monitoreo.") or str(etype).startswith("monitoreo."):
        out.write(json.dumps({"seq": m.get("seq"), "subject": subj, "time": m.get("time"), "payload": payload if payload is not None else raw.decode("utf-8", "replace")}) + "\n")
        seqs.append(str(m.get("seq")))
        per[subj] = per.get(subj, 0) + 1
out.close()
for k in sorted(per):
    print(f"# {k}: {per[k]}", file=sys.stderr)
print(" ".join(seqs))
')" || die "DLQ export failed" 1
  n_dlq=$(echo "$SEQS" | wc -w)
  say "  exported $n_dlq dead letter(s) → $(basename "$DLQ_FILE")"
  if [ "$n_dlq" -gt 0 ]; then
    NATSBOX <<NATS || die "removing the monitoreo dead letters failed" 1
for s in $SEQS; do N stream rmm VIJOR_DLQ \$s -f >/dev/null; done
NATS
    say "  removed $n_dlq message(s) from VIJOR_DLQ"
  fi
else
  : > "$DLQ_FILE"; chmod 600 "$DLQ_FILE"
  say "  VIJOR_DLQ empty or absent: 0 dead letters"
fi
NATSBOX <<'NATS' || die "deleting the monitoreo consumer/stream failed" 1
if N consumer info VIJOR_CLIENTES monitoreo-on-clientes >/dev/null 2>&1; then
  N consumer rm VIJOR_CLIENTES monitoreo-on-clientes -f >/dev/null && echo "  deleted consumer monitoreo-on-clientes (VIJOR_CLIENTES)"
else echo "  consumer monitoreo-on-clientes already gone"; fi
if N stream info VIJOR_MONITOREO >/dev/null 2>&1; then
  N stream rm VIJOR_MONITOREO -f >/dev/null && echo "  deleted stream VIJOR_MONITOREO (and its durables)"
else echo "  stream VIJOR_MONITOREO already gone"; fi
NATS

# ── 5. Postgres ────────────────────────────────────────────────────────────────────────────────────
say "step 5: Postgres"
if db_exists; then
  [ -n "$(latest_dump)" ] || die "no dump of $OLD_DB in $OUT: the database is not dropped" 1
  printf 'DROP DATABASE IF EXISTS %s WITH (FORCE);\n' "$OLD_DB" | PSQL postgres || die "DROP DATABASE failed" 1
  say "  dropped database $OLD_DB"
else
  say "  database $OLD_DB already gone"
fi
printf "SELECT 'DROP ROLE ' || quote_ident(rolname) FROM pg_roles WHERE rolname = '%s' \\\\gexec\n" "$OLD_ROLE" | PSQL postgres \
  || die "DROP ROLE failed" 1
say "  role $OLD_ROLE dropped (or already gone)"

# ── 6. for a person ────────────────────────────────────────────────────────────────────────────────
say "step 6: what remains for a person"
cat <<TODO
  - env files: delete the keys RMM_MODE, RMM_BASE_URL, RMM_API_KEY, RMM_WEBHOOK_SECRET, RMM_BACKUP_MAX_AGE_HOURS,
    LINK_* , DEVICE_ACTIVE_DAYS and PG_PASS_MONITOREO; add the NETOPS_* block and PG_PASS_INTEGRACIONES
    (infra/compose/.env.<env>.example) — services/monitoreo/.env in dev is gone with the module
  - Tactical RMM: re-point its URL Actions / webhooks to Vijor NetOps (NetOps owns the RMM from Phase 8)
  - Vijor NetOps: load $OUT/monitoreo-handover-*.csv (carrier data) and agents-*.csv
  - keep $OUT (dump + CSVs + DLQ export) with the release record; it is the only copy of the carrier data
TODO
say "retire-monitoreo: done"
exit 0
