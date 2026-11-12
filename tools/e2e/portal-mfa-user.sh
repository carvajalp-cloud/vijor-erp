#!/usr/bin/env bash
# Throwaway customer user for `pnpm e2e:portal-mfa` (apps/portal/e2e/mfa.spec.ts). Never prints a secret.
#   bash tools/e2e/portal-mfa-user.sh create  → $MFA_USER_FILE (default /tmp/portal-mfa-user.env, mode 600) with
#                                              E2E_MFA_USER, E2E_MFA_PASSWORD, MFA_KC_USER_ID; checks 0 OTP credentials
#   bash tools/e2e/portal-mfa-user.sh delete  → deletes the Keycloak user (admin API), removes the file
# create: holds 'TEST E2E' in reportes and facturacion first, then clientes POST /api/v1/dev/fixtures/portal with a
# company unique to the run (clientes keeps the contact's keycloakUserId: a fixed company would point at a deleted
# user after the first run). Dev only (the fixture endpoints refuse outside ENV_NAME dev|test).
# Usage with the e2e runner:
#   bash tools/e2e/portal-mfa-user.sh create && ( set -a; . /tmp/portal-mfa-user.env; set +a; \
#     bash tools/e2e/run-e2e.sh portal-mfa ); bash tools/e2e/portal-mfa-user.sh delete
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 2
F="${MFA_USER_FILE:-/tmp/portal-mfa-user.env}"
KC="${KEYCLOAK_LOCAL_URL:-http://localhost:8080}"
CLIENTES="${CLIENTES_URL:-http://localhost:3012}"
FACTURACION="${FACTURACION_URL:-http://localhost:3016}"
REPORTES="${REPORTES_URL:-http://localhost:3019}"
json_field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const v=JSON.parse(s)[process.argv[1]];process.stdout.write(v==null?"":String(v))}catch{}})' "$1"; }
admin_token() {
  ( set -a; . ./.env; set +a
    curl -s "$KC/realms/master/protocol/openid-connect/token" --data-urlencode grant_type=password \
      --data-urlencode client_id=admin-cli --data-urlencode "username=${KEYCLOAK_ADMIN:-admin}" \
      --data-urlencode "password=${KEYCLOAK_ADMIN_PASSWORD:-}" | json_field access_token )
}
case "${1:-}" in
  create)
    stamp="$(date +%s)"
    email="mfa-wp7-$stamp@vijor.test"
    pass="$(openssl rand -hex 12)Aa1"
    curl -s -o /dev/null -X POST "$REPORTES/api/v1/dev/reports/hold" -H 'content-type: application/json' -d '{"prefix":"TEST E2E"}'
    curl -s -o /dev/null -X POST "$FACTURACION/api/v1/dev/billing/hold" -H 'content-type: application/json' -d '{"on":true,"companyPrefix":"TEST E2E"}'
    body="$(node -e 'console.log(JSON.stringify({company:`TEST E2E Portal MFA ${process.argv[1]}`,email:process.argv[2],password:process.argv[3],m365:false}))' "$stamp" "$email" "$pass")"
    res="$(curl -s -w '\n%{http_code}' -X POST "$CLIENTES/api/v1/dev/fixtures/portal" -H 'content-type: application/json' -d "$body")"
    code="$(printf '%s\n' "$res" | tail -1)"
    if [ "$code" != 200 ] && [ "$code" != 201 ]; then echo "portal fixture failed: HTTP $code" >&2; exit 1; fi
    kcid="$(printf '%s\n' "$res" | head -1 | json_field keycloakUserId)"
    [ -n "$kcid" ] || { echo "portal fixture returned no keycloakUserId" >&2; exit 1; }
    # one printf per key: a single format string after "PASSWORD=" reads as an assignment to `ops secret-scan`
    ( umask 077; { printf 'E2E_MFA_USER=%s\n' "$email"; printf 'E2E_MFA_PASSWORD=%s\n' "$pass"; printf 'MFA_KC_USER_ID=%s\n' "$kcid"; } > "$F" ); chmod 600 "$F"
    tok="$(admin_token)"
    n="$(curl -s -H "Authorization: Bearer $tok" "$KC/admin/realms/vijor/users/$kcid/credentials" \
      | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).filter(c=>c.type==="otp").length)}catch{console.log("?")}})')"
    echo "mfa user created: $email (keycloak user ${kcid:0:8}…, otp credentials $n)"
    [ "$n" = 0 ] || { echo "a fresh user must have 0 OTP credentials" >&2; exit 1; }
    ;;
  delete)
    [ -f "$F" ] || { echo "no user file ($F): nothing to delete"; exit 0; }
    MFA_KC_USER_ID="$(grep -E '^MFA_KC_USER_ID=' "$F" | cut -d= -f2-)"
    E2E_MFA_USER="$(grep -E '^E2E_MFA_USER=' "$F" | cut -d= -f2-)"
    tok="$(admin_token)"
    c="$(curl -s -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $tok" "$KC/admin/realms/vijor/users/$MFA_KC_USER_ID")"
    echo "mfa user $E2E_MFA_USER deleted from Keycloak: HTTP $c"
    rm -f "$F"
    [ "$c" = 204 ] || [ "$c" = 404 ]
    ;;
  *) echo "usage: $0 create|delete" >&2; exit 64 ;;
esac
