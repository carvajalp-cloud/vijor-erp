#!/usr/bin/env bash
# Dev seed for Keycloak (realm vijor): service-account roles for clientes-service and one user per role.
# Idempotent. Needs the root .env (KEYCLOAK_ADMIN, KEYCLOAK_ADMIN_PASSWORD) and Keycloak on KEYCLOAK_URL (default http://localhost:8080).
#   bash infra/keycloak/seed-dev-users.sh
# Dev users (password = DEV_USER_PASSWORD, default "vijor-dev-2026"): admin@vijor.test, ventas@vijor.test, tecnico@vijor.test,
# coordinador@vijor.test, contador@vijor.test. Never run against staging/prod.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
set -a; [ -f "$ROOT/.env" ] && . "$ROOT/.env"; set +a
KC="${KEYCLOAK_URL_ADMIN:-http://localhost:8080}"
REALM="vijor"
PASS="${DEV_USER_PASSWORD:-vijor-dev-2026}"

token() {
  curl -fsS -X POST "$KC/realms/master/protocol/openid-connect/token" -d grant_type=password -d client_id=admin-cli \
    -d "username=${KEYCLOAK_ADMIN:-admin}" -d "password=${KEYCLOAK_ADMIN_PASSWORD:?KEYCLOAK_ADMIN_PASSWORD}" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>process.stdout.write(JSON.parse(d).access_token))'
}
T="$(token)"
api() { curl -sS -H "Authorization: Bearer $T" -H "Content-Type: application/json" "$@"; }
json() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const v=JSON.parse(d||'null');console.log($1)})"; }

echo "== service account clientes-service → realm-management: manage-users, view-users, query-users, view-realm"
CLIENT_ID=$(api "$KC/admin/realms/$REALM/clients?clientId=clientes-service" | json 'v[0].id')
SA_USER=$(api "$KC/admin/realms/$REALM/clients/$CLIENT_ID/service-account-user" | json 'v.id')
RM_ID=$(api "$KC/admin/realms/$REALM/clients?clientId=realm-management" | json 'v[0].id')
# view-realm: reading a realm role by name (GET /roles/cliente) before mapping it to the new portal user
ROLES=$(api "$KC/admin/realms/$REALM/clients/$RM_ID/roles" | json 'JSON.stringify(v.filter(r=>["manage-users","view-users","query-users","view-realm"].includes(r.name)))')
api -X POST "$KC/admin/realms/$REALM/users/$SA_USER/role-mappings/clients/$RM_ID" -d "$ROLES" >/dev/null && echo "   ok"
# the client is not "full scope": the same roles must also be in its scope mappings or they never land in the token (admin API → 403)
api -X POST "$KC/admin/realms/$REALM/clients/$CLIENT_ID/scope-mappings/clients/$RM_ID" -d "$ROLES" >/dev/null && echo "   scope mappings: $(api "$KC/admin/realms/$REALM/clients/$CLIENT_ID/scope-mappings/clients/$RM_ID" | json 'v.map(r=>r.name).join(" ")')"

echo "== user profile: managed attribute accountId (unmanaged attributes are dropped by Keycloak; the portal token needs this one)"
UP=$(api "$KC/admin/realms/$REALM/users/profile")
if [ -z "$(echo "$UP" | json "(v.attributes.find(a=>a.name==='accountId')||{}).name||''")" ]; then
  echo "$UP" | json 'JSON.stringify({...v, attributes:[...v.attributes, {name:"accountId", displayName:"Cuenta en el ERP", permissions:{view:["admin","user"], edit:["admin"]}, multivalued:false}]})' > /tmp/vijor-user-profile.json
  api -X PUT "$KC/admin/realms/$REALM/users/profile" -d @/tmp/vijor-user-profile.json >/dev/null && echo "   created"
else
  echo "   exists"
fi

echo "== client scope vijor-account (accountId + realm roles claims)"
SCOPES_JSON=$(api "$KC/admin/realms/$REALM/client-scopes")
if [ -z "$(echo "$SCOPES_JSON" | json "(v.find(s=>s.name==='vijor-account')||{}).id||''")" ]; then
  api -X POST "$KC/admin/realms/$REALM/client-scopes" -d '{"name":"vijor-account","description":"Vijor: accountId del cliente y roles del realm en el token","protocol":"openid-connect","attributes":{"include.in.token.scope":"true","display.on.consent.screen":"false"},"protocolMappers":[{"name":"accountId","protocol":"openid-connect","protocolMapper":"oidc-usermodel-attribute-mapper","consentRequired":false,"config":{"user.attribute":"accountId","claim.name":"accountId","jsonType.label":"String","id.token.claim":"true","access.token.claim":"true","userinfo.token.claim":"true"}},{"name":"realm roles","protocol":"openid-connect","protocolMapper":"oidc-usermodel-realm-role-mapper","consentRequired":false,"config":{"multivalued":"true","claim.name":"roles","jsonType.label":"String","id.token.claim":"true","access.token.claim":"true"}}]}' >/dev/null
  SCOPES_JSON=$(api "$KC/admin/realms/$REALM/client-scopes")
  echo "   created"
else
  echo "   exists"
fi
echo "== default client scopes for the public clients"
for client in erp portal tecnico; do
  CID=$(api "$KC/admin/realms/$REALM/clients?clientId=$client" | json 'v[0].id')
  for scope in basic profile email roles web-origins acr vijor-account; do
    SID=$(echo "$SCOPES_JSON" | json "(v.find(s=>s.name==='$scope')||{}).id||''")
    [ -n "$SID" ] && api -X PUT "$KC/admin/realms/$REALM/clients/$CID/default-client-scopes/$SID" >/dev/null
  done
  echo "   $client: $(api "$KC/admin/realms/$REALM/clients/$CID/default-client-scopes" | json 'v.map(s=>s.name).join(" ")')"
done

for role in admin ventas tecnico coordinador contador; do
  email="$role@vijor.test"
  echo "== user $email ($role)"
  EXISTING=$(api "$KC/admin/realms/$REALM/users?exact=true&email=$email" | json 'v[0]?v[0].id:""')
  if [ -z "$EXISTING" ]; then
    api -X POST "$KC/admin/realms/$REALM/users" -d "{\"username\":\"$email\",\"email\":\"$email\",\"emailVerified\":true,\"enabled\":true,\"firstName\":\"$(tr '[:lower:]' '[:upper:]' <<< "${role:0:1}")${role:1}\",\"lastName\":\"Vijor\",\"credentials\":[{\"type\":\"password\",\"value\":\"$PASS\",\"temporary\":false}]}" >/dev/null
    EXISTING=$(api "$KC/admin/realms/$REALM/users?exact=true&email=$email" | json 'v[0].id')
    echo "   created"
  else
    echo "   exists"
  fi
  ROLE_JSON=$(api "$KC/admin/realms/$REALM/roles/$role")
  api -X POST "$KC/admin/realms/$REALM/users/$EXISTING/role-mappings/realm" -d "[$ROLE_JSON]" >/dev/null
done
echo "done — dev password: $PASS (change DEV_USER_PASSWORD to use another)"
