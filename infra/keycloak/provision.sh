#!/usr/bin/env bash
# Post-import provisioning of the vijor realm in STAGING / PRODUCTION (contract §11.1). NEVER run in Phase 7.
# Everything the realm needs is in realm-vijor.production.json (imported by `vijor/keycloak` on its first start), so this
# script changes nothing by default: it prints the owner's checklist and, with --verify, runs read-only checks.
#
#   bash infra/keycloak/provision.sh                 # print the checklist
#   bash infra/keycloak/provision.sh --verify        # read-only checks against KEYCLOAK_URL (needs the env below)
#
# --verify reads (never prints): KEYCLOAK_URL (public https://id.<apex>), VIJOR_OPS_SECRET. It requests a vijor-ops
# client-credentials token and checks the realm through the admin API with it (vijor-ops has view-realm).
# It refuses ENV_NAME dev|test (dev uses seed-dev-users.sh) and never writes anything.
set -uo pipefail
MODE="${1:-checklist}"

checklist() {
  cat <<'EOF'
Keycloak — post-import checklist (staging, then production). Tick each line in docs/runbooks/go-live-checklist.md.
 1. The first start imported realm "vijor" (log line "Realm 'vijor' imported"); later starts skip it (existing realm kept).
 2. Bootstrap admin (KC_BOOTSTRAP_ADMIN_USERNAME / _PASSWORD, secret S6): sign in to the MASTER realm admin console,
    create a personal admin user in master with OTP, then delete or disable the bootstrap user. Restrict the admin
    console by IP at the edge (owner decision O10).
 3. Realm vijor → Realm settings → Email: "Test connection" with the real SMTP relay on port 587 (KC_SMTP_*, secret S10).
 4. Create the first staff user with realm role admin: the first sign-in must ask to configure OTP ("vijor browser"
    flow, D26). Other staff roles sign in with password only unless the owner extends OTP (O9).
 5. vijor-ops: Clients → vijor-ops → Credentials: the secret equals VIJOR_OPS_SECRET of .env.<env>
    (or regenerate it there and copy it to .env.<env>; see docs/runbooks/credential-rotation.md). Then run --verify.
 6. clientes-service: same check against CLIENTES_SERVICE_SECRET; clientes /status must show the admin client ready.
 7. Portal MFA (PORTAL_MFA_ENFORCED, decision O8): the flow "portal browser" is already bound to the portal client and
    default.acr.values is "pwd", so nothing changes until the flag is switched in the env template of portal + services.
    Smoke after switching it: docs/runbooks/deploy.md "MFA smoke".
 8. Never PUT a partial representation through the admin API: PUT replaces the whole object (clients, realm, user
    profile). Always GET → modify → PUT the full representation.
EOF
}

verify() {
  case "${ENV_NAME:-}" in dev|test) echo "refused: ENV_NAME=${ENV_NAME} — dev uses infra/keycloak/seed-dev-users.sh" >&2; exit 2 ;; esac
  : "${KEYCLOAK_URL:?KEYCLOAK_URL (https://id.<apex>)}" "${VIJOR_OPS_SECRET:?VIJOR_OPS_SECRET}"
  KC="$KEYCLOAK_URL" node --input-type=module - <<'NODE'
const KC = process.env.KC, REALM = "vijor";
let failed = 0;
const check = (ok, label) => { console.log(`${ok ? "OK  " : "FAIL"} ${label}`); if (!ok) failed++; };
const t = await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, { method: "POST", body: new URLSearchParams({ grant_type: "client_credentials", client_id: "vijor-ops", client_secret: process.env.VIJOR_OPS_SECRET }) });
check(t.ok, `vijor-ops client-credentials token (${t.status})`);
if (!t.ok) process.exit(1);
const access = (await t.json()).access_token;
const claims = JSON.parse(Buffer.from(access.split(".")[1], "base64url").toString());
check((claims.realm_access?.roles ?? []).includes("admin"), `token realm_access.roles = ${(claims.realm_access?.roles ?? []).join(" ")}`);
const get = async (p) => { const r = await fetch(`${KC}/admin/realms/${REALM}${p}`, { headers: { Authorization: `Bearer ${access}` } }); if (!r.ok) throw new Error(`GET ${p} → ${r.status}`); return r.json(); };
try {
  const realm = await get("");
  check(realm.attributes?.["acr.loa.map"] === JSON.stringify({ pwd: 1, mfa: 2 }), "acr.loa.map");
  check(realm.browserFlow === "vijor browser", `browserFlow = ${realm.browserFlow}`);
  check(realm.sslRequired === "external" && realm.bruteForceProtected === true, "sslRequired external, brute force on");
  check(!!realm.smtpServer?.host && !realm.smtpServer.host.startsWith("${"), "SMTP host set (placeholder resolved)");
  const flows = await get("/authentication/flows");
  check(flows.some((f) => f.alias === "portal browser") && flows.some((f) => f.alias === "vijor browser"), "flows \"portal browser\" and \"vijor browser\" present");
  // vijor-ops holds view-realm/manage-realm/view-clients/query-groups (the export needs them), not manage-clients: the portal binding override, default.acr.values and the
  // https redirect URIs of erp/portal/tecnico are checked in the admin console (checklist items 4–7).
} catch (e) { check(false, e.message); }
console.log(failed === 0 ? "VERIFY OK" : `VERIFY FAILED (${failed})`);
process.exit(failed === 0 ? 0 : 1);
NODE
}

case "$MODE" in
  checklist) checklist ;;
  --verify) verify ;;
  *) echo "usage: $0 [--verify]" >&2; exit 2 ;;
esac
