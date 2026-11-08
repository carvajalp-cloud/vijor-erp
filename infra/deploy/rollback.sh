#!/usr/bin/env bash
# rollback.sh <staging|prod|rehearsal> <component|all> [--to <tag>] [--yes]       (CONTRACT §2 F2)
#
# Target tag: --to, or the component's value in infra/compose/state/<env>.tags.prev. `up -d --no-deps`,
# health wait, summary. `all` rolls back every first-party component that has a previous tag, in reverse
# deploy order. Migrations are forward-only and additive (expand/contract): the previous code runs on the
# newer schema. When data itself must go back: docs/runbooks/backup-restore.md §replace.
# prod asks for the environment name at the terminal.
set -uo pipefail
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

usage() { echo "usage: rollback.sh <staging|prod|rehearsal> <component|all> [--to <tag>] [--yes]" >&2; exit 2; }
[ $# -ge 2 ] || usage
ENV="$1"; TARGET="$2"; shift 2
case "$ENV" in staging|prod|rehearsal) ;; *) usage ;; esac
TO=""; YES=0
while [ $# -gt 0 ]; do
  case "$1" in
    --to) TO="${2:-}"; shift 2 ;;
    --yes) YES=1; shift ;;
    *) usage ;;
  esac
done
[ "$YES" = 1 ] || fail "add --yes to confirm (nothing was changed)"
[ -z "$TO" ] || [[ "$TO" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,100}$ ]] || fail "invalid tag '$TO'"
if [ "$ENV" = prod ]; then
  [ -r /dev/tty ] || fail "prod needs an interactive terminal for the confirmation"
  read -r -p "Type the environment name to roll back $TARGET in production: " ANSWER </dev/tty
  [ "$ANSWER" = prod ] || fail "confirmation did not match; nothing was changed"
fi

TAGS_FILE="$STATE_DIR/$ENV.tags"
PREV_FILE="$STATE_DIR/$ENV.tags.prev"

if [ "$TARGET" = all ]; then
  [ -z "$TO" ] || fail "--to applies to one component, not to all"
  LIST="$(order_lines | awk '{ print $2 }' | tac)"
else
  in_list "$TARGET" $FIRST_PARTY || fail "$TARGET is not a tagged component (third-party images are pinned in stack.yml)"
  LIST="$TARGET"
fi

FAILED=0
for c in $LIST; do
  in_list "$c" $FIRST_PARTY || continue
  in_list "$c" $ONE_SHOTS && continue
  var="$(tag_var "$c")"
  cur="$(current_tag "$c")"
  to="$TO"
  [ -n "$to" ] || to="$(kv_get "$PREV_FILE" "$var")"
  if [ -z "$to" ] || [ "$to" = none ]; then
    [ "$TARGET" = all ] && continue
    fail "no previous tag for $c in $PREV_FILE; pass --to <tag>"
  fi
  [ "$to" = "$cur" ] && { summary_add "$c" "$cur" "$to" "unchanged" "0" "already on that tag"; continue; }
  start=$(date +%s)
  say "$c: $cur → $to"
  kv_set "$PREV_FILE" "$var" "$cur"
  kv_set "$TAGS_FILE" "$var" "$to"
  ok=1
  VC "$c" up -d --no-deps "$c" </dev/null || ok=0
  [ "$ok" = 1 ] && { wait_healthy "$c" "$(timeout_for "$c")" || ok=0; }
  if [ "$ok" = 1 ]; then summary_add "$c" "$cur" "$to" "healthy" "$(( $(date +%s) - start ))" "rolled back"
  else summary_add "$c" "$cur" "$to" "FAILED" "$(( $(date +%s) - start ))"; FAILED=1; fi
done

summary_print
[ "$FAILED" = 0 ] || { say "rollback $ENV $TARGET: FAILED"; exit 1; }
say "rollback $ENV $TARGET: OK"
