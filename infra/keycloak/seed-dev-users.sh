#!/usr/bin/env bash
# Dev seed for Keycloak (realm vijor): service-account roles for clientes-service and one user per role;
# Phase 7: realm attribute acr.loa.map, flow "portal browser" bound to the portal client (default.acr.values=pwd),
# confidential client vijor-ops (secret VIJOR_OPS_SECRET from the root .env, default vijor-ops-dev-secret).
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

# ── Phase 7 (contract §11.1/§11.2, D25, D27): portal step-up flow, LoA map, binding, vijor-ops client ─────────────────
# Node (fetch) instead of curl: the flow needs ordered executions, sub-flows, configs and requirement updates.
# Every update of an existing representation is GET → modify → PUT of the FULL representation (PUT replaces).
# Prints names, ids and role lists only — never a secret.
KC="$KC" REALM="$REALM" node --input-type=module - <<'NODE'
const KC = process.env.KC, REALM = process.env.REALM;
const enc = encodeURIComponent;
let tok = "", tokAt = 0;
async function token() {
  if (Date.now() - tokAt < 30_000) return tok;
  const r = await fetch(`${KC}/realms/master/protocol/openid-connect/token`, { method: "POST",
    body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", username: process.env.KEYCLOAK_ADMIN || "admin", password: process.env.KEYCLOAK_ADMIN_PASSWORD || "" }) });
  if (!r.ok) throw new Error(`admin token → ${r.status}`);
  tok = (await r.json()).access_token; tokAt = Date.now(); return tok;
}
async function call(method, path, body) {
  const r = await fetch(`${KC}/admin/realms/${REALM}${path}`, { method,
    headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const get = (p) => call("GET", p);

// 1. realm attribute acr.loa.map
const realm = await get("");
const LOA = JSON.stringify({ pwd: 1, mfa: 2 });
console.log("== realm attribute acr.loa.map");
if (realm.attributes?.["acr.loa.map"] === LOA) console.log("   exists");
else { realm.attributes = { ...(realm.attributes ?? {}), "acr.loa.map": LOA }; await call("PUT", "", realm); console.log(`   set ${LOA}`); }

// 2. flow "portal browser" (§11.2)
const FLOW = "portal browser";
const EXPECTED = [
  [0, "auth-cookie", "ALTERNATIVE"],
  [0, "flow:portal forms", "ALTERNATIVE"],
  [1, "flow:level 1", "CONDITIONAL"],
  [2, "conditional-level-of-authentication", "REQUIRED", { "loa-condition-level": "1", "loa-max-age": "36000" }],
  [2, "auth-username-password-form", "REQUIRED"],
  [1, "flow:level 2", "CONDITIONAL"],
  [2, "conditional-level-of-authentication", "REQUIRED", { "loa-condition-level": "2", "loa-max-age": "43200" }],
  [2, "auth-otp-form", "REQUIRED"],
];
const keyOf = (e) => (e.authenticationFlow ? `flow:${e.displayName}` : e.providerId);
const execs = () => get(`/authentication/flows/${enc(FLOW)}/executions`);
async function matches() {
  const list = await execs();
  if (list.length !== EXPECTED.length) return false;
  for (let i = 0; i < list.length; i++) {
    const [lvl, key, req, cfg] = EXPECTED[i]; const e = list[i];
    if (e.level !== lvl || keyOf(e) !== key || e.requirement !== req) return false;
    if (cfg) {
      if (!e.authenticationConfig) return false;
      const c = (await get(`/authentication/config/${e.authenticationConfig}`)).config ?? {};
      if (Object.entries(cfg).some(([k, v]) => c[k] !== v)) return false;
    }
  }
  return true;
}
async function portalClient() { return (await get(`/clients?clientId=portal`))[0]; }
console.log(`== flow "${FLOW}" (cookie | forms: level 1 password, level 2 OTP)`);
let flow = (await get("/authentication/flows")).find((f) => f.alias === FLOW);
if (flow && (await matches())) console.log("   exists (structure verified)");
else {
  if (flow) {   // wrong shape: unbind, delete, rebuild
    const pc = await portalClient();
    if (pc.authenticationFlowBindingOverrides?.browser === flow.id) {
      const { browser, ...rest } = pc.authenticationFlowBindingOverrides; pc.authenticationFlowBindingOverrides = rest;
      await call("PUT", `/clients/${pc.id}`, pc);
    }
    await call("DELETE", `/authentication/flows/${flow.id}`); console.log("   wrong structure: deleted, rebuilding");
  }
  await call("POST", "/authentication/flows", { alias: FLOW, description: "Portal: contraseña (nivel 1) y código de un solo uso (nivel 2)", providerId: "basic-flow", topLevel: true, builtIn: false });
  const addExec = (parent, provider) => call("POST", `/authentication/flows/${enc(parent)}/executions/execution`, { provider });
  const addFlow = (parent, alias, description) => call("POST", `/authentication/flows/${enc(parent)}/executions/flow`, { alias, type: "basic-flow", provider: "registration-page-form", description });
  await addExec(FLOW, "auth-cookie");
  await addFlow(FLOW, "portal forms", "Portal: formularios por nivel");
  await addFlow("portal forms", "level 1", "Portal: nivel 1 (contraseña)");
  await addExec("level 1", "conditional-level-of-authentication");
  await addExec("level 1", "auth-username-password-form");
  await addFlow("portal forms", "level 2", "Portal: nivel 2 (código de un solo uso)");
  await addExec("level 2", "conditional-level-of-authentication");
  await addExec("level 2", "auth-otp-form");
  const list = await execs();
  for (let i = 0; i < EXPECTED.length; i++) {
    const [, key, req, cfg] = EXPECTED[i]; const e = list[i];
    if (keyOf(e) !== key) throw new Error(`unexpected execution order at ${i}: ${keyOf(e)}`);
    if (e.requirement !== req) await call("PUT", `/authentication/flows/${enc(FLOW)}/executions`, { ...e, requirement: req });
    if (cfg) await call("POST", `/authentication/executions/${e.id}/config`, { alias: `portal loa ${cfg["loa-condition-level"]}`, config: cfg });
  }
  if (!(await matches())) throw new Error(`flow "${FLOW}" does not match §11.2 after creation`);
  flow = (await get("/authentication/flows")).find((f) => f.alias === FLOW);
  console.log("   created (structure verified)");
}
for (const e of await execs()) console.log(`   ${"  ".repeat(e.level)}${e.displayName} ${e.requirement}`);

// 3. portal client: browser binding override + default.acr.values (full representation PUT)
console.log("== client portal: browser flow override + default.acr.values=pwd");
const pc = await portalClient();
if (pc.authenticationFlowBindingOverrides?.browser === flow.id && pc.attributes?.["default.acr.values"] === "pwd") console.log("   exists");
else {
  pc.authenticationFlowBindingOverrides = { ...(pc.authenticationFlowBindingOverrides ?? {}), browser: flow.id };
  pc.attributes = { ...(pc.attributes ?? {}), "default.acr.values": "pwd" };
  await call("PUT", `/clients/${pc.id}`, pc); console.log("   set");
}

// 4. client vijor-ops (confidential, service account, not full scope)
console.log("== client vijor-ops (service account: realm role admin + realm-management view-realm, manage-realm, view-clients, query-groups)");
const secret = process.env.VIJOR_OPS_SECRET || "vijor-ops-dev-secret";
const desired = { clientId: "vijor-ops", name: "Operaciones (llamadas de administración post-despliegue y exportación del realm)", enabled: true,
  protocol: "openid-connect", publicClient: false, clientAuthenticatorType: "client-secret", secret, serviceAccountsEnabled: true,
  standardFlowEnabled: false, implicitFlowEnabled: false, directAccessGrantsEnabled: false, fullScopeAllowed: false };
let ops = (await get(`/clients?clientId=vijor-ops`))[0];
if (!ops) { await call("POST", "/clients", desired); ops = (await get(`/clients?clientId=vijor-ops`))[0]; console.log("   created"); }
else { await call("PUT", `/clients/${ops.id}`, { ...ops, ...desired }); console.log("   exists (settings and secret re-applied)"); }
const sa = await get(`/clients/${ops.id}/service-account-user`);
const rm = (await get(`/clients?clientId=realm-management`))[0];
const adminRole = await get(`/roles/admin`);
const rmRoles = (await get(`/clients/${rm.id}/roles`)).filter((r) => ["view-realm", "manage-realm", "view-clients", "query-groups"].includes(r.name)); // partial export needs view-clients + query-groups
await call("POST", `/users/${sa.id}/role-mappings/realm`, [adminRole]);
await call("POST", `/users/${sa.id}/role-mappings/clients/${rm.id}`, rmRoles);
await call("POST", `/clients/${ops.id}/scope-mappings/realm`, [adminRole]);
await call("POST", `/clients/${ops.id}/scope-mappings/clients/${rm.id}`, rmRoles);
console.log(`   role mappings: ${(await get(`/users/${sa.id}/role-mappings/realm`)).map((r) => r.name).sort().join(" ")} | ${(await get(`/users/${sa.id}/role-mappings/clients/${rm.id}`)).map((r) => r.name).sort().join(" ")}`);
console.log(`   scope mappings: ${(await get(`/clients/${ops.id}/scope-mappings/realm`)).map((r) => r.name).join(" ")} | ${(await get(`/clients/${ops.id}/scope-mappings/clients/${rm.id}`)).map((r) => r.name).sort().join(" ")}`);
// default scopes: basic (sub claim, required by the kit's toUser), roles, vijor-account — nothing else
const scopes = await get("/client-scopes");
const want = ["basic", "roles", "vijor-account"];
for (const s of await get(`/clients/${ops.id}/default-client-scopes`)) if (!want.includes(s.name)) await call("DELETE", `/clients/${ops.id}/default-client-scopes/${s.id}`);
for (const n of want) { const s = scopes.find((x) => x.name === n); if (s) await call("PUT", `/clients/${ops.id}/default-client-scopes/${s.id}`); }
console.log(`   default scopes: ${(await get(`/clients/${ops.id}/default-client-scopes`)).map((s) => s.name).sort().join(" ")}`);
NODE

echo "done — dev password: $PASS (change DEV_USER_PASSWORD to use another)"
