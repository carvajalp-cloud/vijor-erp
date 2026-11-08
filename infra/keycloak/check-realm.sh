#!/usr/bin/env bash
# Throwaway import check of the production realm (contract §11.1 "Validation"; used by demo:phase7 step 13 and the gate).
# Starts container vijor-p7-kc-check from vijor/keycloak:p7 in `start-dev --import-realm` mode (H2 in memory, no volume),
# published only on 127.0.0.1:18081, --memory 1g, dummy values for every ${PLACEHOLDER} of the realm file; then checks:
#   realm settings (acr.loa.map, browserFlow "vijor browser", OTP policy, password policy, no users but service accounts),
#   flow "portal browser" (shape of §11.2) and "vijor browser", the portal client's effective browser flow alias,
#   vijor-ops (service account, not full scope, role AND scope mappings incl. realm role admin, token carries admin),
#   and that a throwaway admin-role user is asked to configure OTP at its first login (D26).
# The container is always removed (trap). Never prints a secret (the bootstrap admin password is generated and never echoed).
# Exit: 0 OK · 1 a check failed · 2 SKIPPED (memory < 1300 MB, another JVM than the dev Keycloak, image missing) — reason printed.
# Run from the repository root on the dev server, under the build lock:  bash infra/keycloak/check-realm.sh
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IMAGE="${KC_CHECK_IMAGE:-vijor/keycloak:p7}"
NAME="vijor-p7-kc-check"
PORT="${KC_CHECK_PORT:-18081}"
REALM_FILE="$ROOT/infra/keycloak/realm-vijor.production.json"
MIN_MB="${KC_CHECK_MIN_MB:-1300}"

avail=$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)
echo "MemAvailable ${avail} MB"
[ "$avail" -ge "$MIN_MB" ] || { echo "IMPORT CHECK SKIPPED (memory: ${avail} MB < ${MIN_MB} MB)"; exit 2; }
jvms=$(pgrep -x java | wc -l)
[ "$jvms" -le 1 ] || { echo "IMPORT CHECK SKIPPED (another JVM besides the dev Keycloak is running: $jvms java processes)"; exit 2; }
docker image inspect "$IMAGE" >/dev/null 2>&1 || { echo "IMPORT CHECK SKIPPED (image $IMAGE missing — build it: docker build -f infra/keycloak/Dockerfile -t $IMAGE infra/keycloak)"; exit 2; }
[ -f "$REALM_FILE" ] || { echo "realm file missing: $REALM_FILE"; exit 1; }
docker rm -f "$NAME" >/dev/null 2>&1 || true
trap 'docker rm -f "$NAME" >/dev/null 2>&1; echo "container $NAME removed"' EXIT

# dummy placeholder values (never real); every ${NAME} of the realm file gets one
export KEYCLOAK_URL="http://127.0.0.1:$PORT" ERP_URL="https://erp.check.invalid" PORTAL_URL="https://portal.check.invalid" \
  TECNICO_URL="https://tecnico.check.invalid" KC_SMTP_HOST="smtp.check.invalid" KC_SMTP_PORT="587" KC_SMTP_FROM="no-reply@check.invalid" \
  KC_SMTP_USER="check" KC_SMTP_PASSWORD="change-me-check" CLIENTES_SERVICE_SECRET="change-me-check-clientes" VIJOR_OPS_SECRET="change-me-check-ops"
ENVARGS=()
for v in $(grep -o '\${[A-Z0-9_]*}' "$REALM_FILE" | tr -d '${}' | sort -u); do
  [ -n "${!v:-}" ] || export "$v=change-me-check"
  ENVARGS+=(-e "$v")
done
KC_BOOTSTRAP_ADMIN_USERNAME="check-admin"
KC_BOOTSTRAP_ADMIN_PASSWORD="$(openssl rand -hex 16)"
export KC_BOOTSTRAP_ADMIN_USERNAME KC_BOOTSTRAP_ADMIN_PASSWORD

echo "== start $NAME ($IMAGE, start-dev --import-realm, H2 in memory, 127.0.0.1:$PORT, 1 GB)"
started=$(date +%s)
docker run -d --name "$NAME" --memory 1g --memory-swap 1g --pids-limit 512 --security-opt no-new-privileges:true \
  -p "127.0.0.1:$PORT:8080" -e KC_BOOTSTRAP_ADMIN_USERNAME -e KC_BOOTSTRAP_ADMIN_PASSWORD "${ENVARGS[@]}" \
  "$IMAGE" start-dev --import-realm --db=dev-mem --http-port=8080 --health-enabled=true --hostname-strict=false >/dev/null || { echo "docker run failed"; exit 1; }
ok=0
for i in $(seq 1 100); do
  [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null)" = true ] || { echo "container stopped"; docker logs --tail 30 "$NAME" 2>&1 | grep -v -i password; exit 1; }
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/realms/vijor/.well-known/openid-configuration")
  [ "$code" = 200 ] && { ok=1; break; }
  [ $(( $(date +%s) - started )) -ge 300 ] && break
  sleep 3
done
[ "$ok" = 1 ] || { echo "realm not served within 300 s"; docker logs --tail 30 "$NAME" 2>&1 | grep -v -i password; exit 1; }
echo "   realm served after $(( $(date +%s) - started )) s; container memory $(docker stats --no-stream --format '{{.MemUsage}}' "$NAME")"
docker logs "$NAME" 2>&1 | grep -iE 'import|realm' | grep -v -i password | tail -3

KC="http://127.0.0.1:$PORT" ERP_URL="$ERP_URL" node --input-type=module - <<'NODE'
import { createHash, randomBytes, randomUUID } from "node:crypto";
const KC = process.env.KC, REALM = "vijor", enc = encodeURIComponent;
let failed = 0;
const check = (ok, label) => { console.log(`   ${ok ? "OK  " : "FAIL"} ${label}`); if (!ok) failed++; };
let tok = "", tokAt = 0;
async function token() {
  if (Date.now() - tokAt < 30_000) return tok;
  const r = await fetch(`${KC}/realms/master/protocol/openid-connect/token`, { method: "POST", body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", username: process.env.KC_BOOTSTRAP_ADMIN_USERNAME, password: process.env.KC_BOOTSTRAP_ADMIN_PASSWORD }) });
  if (!r.ok) throw new Error(`admin token ${r.status}`); tok = (await r.json()).access_token; tokAt = Date.now(); return tok;
}
async function call(method, path, body) {
  const r = await fetch(`${KC}/admin/realms/${REALM}${path}`, { method, headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const t = await r.text(); if (!r.ok) throw new Error(`${method} ${path} → ${r.status}`); return t ? JSON.parse(t) : null;
}
const get = (p) => call("GET", p);
const names = (l) => l.map((r) => r.name).sort();
let userId = null;
try {
  console.log("== realm");
  const realm = await get("");
  check(realm.attributes?.["acr.loa.map"] === JSON.stringify({ pwd: 1, mfa: 2 }), "acr.loa.map = {\"pwd\":1,\"mfa\":2}");
  check(realm.browserFlow === "vijor browser", `browserFlow = "vijor browser" (is "${realm.browserFlow}")`);
  check(realm.otpPolicyType === "totp" && realm.otpPolicyAlgorithm === "HmacSHA1" && realm.otpPolicyDigits === 6 && realm.otpPolicyPeriod === 30, "OTP policy totp/HmacSHA1/6/30");
  check(/length\(12\)/.test(realm.passwordPolicy ?? ""), "password policy length(12)");
  check(realm.bruteForceProtected === true && realm.registrationAllowed === false && realm.sslRequired === "external", "brute force on, registration off, sslRequired external");
  const users = (await get("/users?max=100&briefRepresentation=true")).filter((u) => !u.username.startsWith("service-account-"));
  check(users.length === 0, `no users imported besides service accounts (${users.length})`);

  console.log("== flows");
  const flows = await get("/authentication/flows");
  const byId = new Map(flows.map((f) => [f.id, f.alias]));
  check(flows.some((f) => f.alias === "vijor browser"), "flow \"vijor browser\" present");
  const portalFlow = flows.find((f) => f.alias === "portal browser");
  check(!!portalFlow, "flow \"portal browser\" present");
  if (portalFlow) {
    const ex = await get(`/authentication/flows/${enc("portal browser")}/executions`);
    const shape = ex.map((e) => `${e.level}:${e.authenticationFlow ? "flow" : e.providerId}:${e.requirement}`).join(" ");
    const want = "0:auth-cookie:ALTERNATIVE 0:flow:ALTERNATIVE 1:flow:CONDITIONAL 2:conditional-level-of-authentication:REQUIRED 2:auth-username-password-form:REQUIRED 1:flow:CONDITIONAL 2:conditional-level-of-authentication:REQUIRED 2:auth-otp-form:REQUIRED";
    check(shape === want, "portal browser = cookie | forms [level 1: LoA 1 + password, level 2: LoA 2 + OTP]");
    const levels = [];
    for (const e of ex.filter((e) => e.providerId === "conditional-level-of-authentication")) levels.push(e.authenticationConfig ? (await get(`/authentication/config/${e.authenticationConfig}`)).config?.["loa-condition-level"] : "none");
    check(levels.join(",") === "1,2", `LoA condition levels 1,2 (${levels.join(",")})`);
  }
  const vex = await get(`/authentication/flows/${enc("vijor browser")}/executions`).catch(() => []);
  check(vex.some((e) => e.providerId === "auth-otp-form") && vex.some((e) => e.providerId === "conditional-user-role"), "vijor browser has conditional OTP by role");

  console.log("== clients");
  const portal = (await get("/clients?clientId=portal"))[0];
  const bound = portal?.authenticationFlowBindingOverrides?.browser;
  check(!!bound && byId.get(bound) === "portal browser", `portal effective browser flow alias = "portal browser" (${bound ? byId.get(bound) ?? "dangling id" : "no override"})`);
  check(portal?.attributes?.["default.acr.values"] === "pwd", "portal default.acr.values = pwd");
  const ops = (await get("/clients?clientId=vijor-ops"))[0];
  check(!!ops && ops.serviceAccountsEnabled === true && ops.fullScopeAllowed === false && ops.publicClient === false && ops.standardFlowEnabled === false, "vijor-ops confidential service account, fullScopeAllowed false");
  if (ops) {
    const rm = (await get("/clients?clientId=realm-management"))[0];
    const sa = await get(`/clients/${ops.id}/service-account-user`);
    const saRealm = names(await get(`/users/${sa.id}/role-mappings/realm`)), saRm = names(await get(`/users/${sa.id}/role-mappings/clients/${rm.id}`));
    const scRealm = names(await get(`/clients/${ops.id}/scope-mappings/realm`)), scRm = names(await get(`/clients/${ops.id}/scope-mappings/clients/${rm.id}`));
    const needRm = ["view-realm", "manage-realm", "view-clients", "query-groups"]; // partial export needs the last two
    check(saRealm.includes("admin") && needRm.every((n) => saRm.includes(n)), `vijor-ops role mappings: ${saRealm.join(" ")} | ${saRm.join(" ")}`);
    check(scRealm.includes("admin") && needRm.every((n) => scRm.includes(n)), `vijor-ops scope mappings: ${scRealm.join(" ")} | ${scRm.join(" ")}`);
    const t = await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, { method: "POST", body: new URLSearchParams({ grant_type: "client_credentials", client_id: "vijor-ops", client_secret: process.env.VIJOR_OPS_SECRET }) });
    const claims = t.ok ? JSON.parse(Buffer.from((await t.json()).access_token.split(".")[1], "base64url")) : {};
    const roles = claims.realm_access?.roles ?? [];
    check(roles.includes("admin"), `vijor-ops token realm_access.roles = ${roles.join(" ") || "(none)"}`);
    if (!claims.sub) console.log("   WARN vijor-ops token has no sub claim (default scope \"basic\" missing) — the kit reads sub as the user id");
  }

  console.log("== admin user asked to configure OTP (D26)");
  const email = `admin-wp7-${Date.now()}@vijor.test`, pass = randomBytes(18).toString("base64url");
  await call("POST", "/users", { username: email, email, emailVerified: true, enabled: true, firstName: "TEST WP7", lastName: "Admin", credentials: [{ type: "password", value: pass, temporary: false }] });
  userId = (await get(`/users?exact=true&email=${enc(email)}`))[0].id;
  await call("POST", `/users/${userId}/role-mappings/realm`, [await get("/roles/admin")]);
  const jar = new Map();
  const req = async (url, init = {}) => { const r = await fetch(url, { ...init, redirect: "manual", headers: { ...(init.headers ?? {}), cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } }); for (const c of r.headers.getSetCookie()) { const kv = c.split(";")[0]; const i = kv.indexOf("="); if (/max-age=0/i.test(c)) jar.delete(kv.slice(0, i)); else jar.set(kv.slice(0, i), kv.slice(i + 1)); } return r; };
  const local = (u) => u.replace(/&amp;/g, "&").replace(/^https?:\/\/[^/]+/, KC);
  const redirect = `${process.env.ERP_URL}/api/auth/callback/keycloak`;
  const verifier = randomBytes(32).toString("base64url");
  const q = new URLSearchParams({ client_id: "erp", response_type: "code", scope: "openid", redirect_uri: redirect, state: randomUUID(), code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" });
  const page = await (await req(`${KC}/realms/${REALM}/protocol/openid-connect/auth?${q}`)).text();
  const action = page.match(/<form[^>]*id="kc-form-login"[^>]*action="([^"]+)"/)?.[1];
  check(!!action, "erp login form shown");
  if (action) {
    let r = await req(local(action), { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ username: email, password: pass, credentialId: "" }) });
    for (let i = 0; i < 10 && (r.status === 302 || r.status === 303); i++) { const loc = r.headers.get("location"); if (loc.startsWith(redirect)) break; r = await req(local(new URL(loc, KC).href)); }
    const html = r.status === 200 ? await r.text() : "";
    check(/id="kc-totp-settings-form"/.test(html), `admin login asks for OTP configuration (status ${r.status}${r.status === 302 ? ", went straight to the app: OTP NOT required" : ""})`);
  }
} catch (e) { console.log(`   FAIL ${e.message}`); failed++; }
finally { if (userId) await call("DELETE", `/users/${userId}`).catch(() => {}); }
console.log(failed === 0 ? "IMPORT CHECK OK" : `IMPORT CHECK FAILED (${failed})`);
process.exit(failed === 0 ? 0 : 1);
NODE
rc=$?
exit $rc
