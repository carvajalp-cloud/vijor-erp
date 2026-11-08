# infra/keycloak

## Files
- `realm-vijor.json` — **dev** import file, read by the dev Keycloak on its **first** start (`--import-realm`). Realm `vijor`, realm roles (`admin ventas tecnico coordinador contador cliente`), public PKCE clients `erp`, `portal`, `tecnico` and the confidential `clientes-service`. URLs and the service secret come from the environment (`${ERP_URL}`, `${CLIENTES_SERVICE_SECRET}`, …). The file deliberately has **no `clientScopes`** block: when it is absent Keycloak creates its built-in scopes (`basic`, `profile`, `email`, `roles`, `web-origins`, `acr`), which the clients reference; a *partial* `clientScopes` block would replace them and break OIDC logins (`invalid_scope`). Keycloak rejects unknown fields (no comments/notes inside the JSON). Unchanged since Phase 2.
- `seed-dev-users.sh` — idempotent dev provisioning after the import (details below). Never run against staging/prod.
- `realm-vijor.production.json` — the **production realm** (Phase 7, D27): sanitized partial export of the dev realm after the seed + production overrides (contract §11.1). Contains `${…}` placeholders only, no users, no keys, no secrets. Its `clientScopes` block is the **complete** exported one, so the warning above does not apply to it.
- `Dockerfile`, `.dockerignore` — image `vijor/keycloak` (Keycloak 26.2.5 pinned by digest, `kc.sh build` with Postgres, health and metrics; the production realm in `/opt/keycloak/data/import/`; `start --optimized --import-realm`; uid 1000; healthcheck on the management port 9000). Build context = this directory (the root `.dockerignore` excludes `infra`; ours sends only the realm file):
  `docker build -f infra/keycloak/Dockerfile -t vijor/keycloak:<tag> --build-arg GIT_SHA=$(git describe --always --dirty) infra/keycloak`.
  `--import-realm` skips an existing realm, so a redeploy never overwrites production changes made in the console; a realm change after go-live is applied through the admin API (GET → modify → PUT), never by re-importing.
- `check-realm.sh` — throwaway import check of the production realm (demo:phase7 step 13 and the gate). See below.
- `provision.sh` — staging/prod post-import checklist and read-only `--verify` (never run in Phase 7).

## Dev seed (`bash infra/keycloak/seed-dev-users.sh`, after any realm import)
- Declares `accountId` as a managed attribute of the user profile (Keycloak silently drops unmanaged attributes; the portal token carries the customer's ERP account in that claim).
- Creates the client scope `vijor-account` (claims `accountId`, `roles`) and attaches it to `erp`, `portal`, `tecnico` with the built-in scopes (incl. `acr`).
- Grants `clientes-service` the `realm-management` roles it needs to create portal users (`manage-users`, `view-users`, `query-users`, `view-realm`) **both** as role mappings of its service account and as scope mappings of the client — the client is not "full scope", so without the scope mapping the roles never reach the token and the admin API answers 403.
- Creates one user per staff role (`admin@vijor.test`, `ventas@…`, `tecnico@…`, `coordinador@…`, `contador@…`, password `vijor-dev-2026`).
- **Phase 7 (contract §11.1/§11.2):**
  - realm attribute `acr.loa.map` = `{"pwd":1,"mfa":2}`;
  - flow `portal browser`: Cookie ALTERNATIVE | `portal forms` ALTERNATIVE → `level 1` CONDITIONAL (Condition - Level of Authentication 1, max age 36000 s; Username Password Form) and `level 2` CONDITIONAL (Condition - Level of Authentication 2, max age 43200 s; OTP Form). The seed verifies the shape on every run and rebuilds the flow if it differs;
  - client `portal`: `authenticationFlowBindingOverrides.browser` = that flow, attribute `default.acr.values` = `pwd`;
  - client `vijor-ops` (confidential, service account, `fullScopeAllowed: false`, no browser or password grant; secret `VIJOR_OPS_SECRET` from the root `.env`, default `vijor-ops-dev-secret`): realm role `admin` and `realm-management` `view-realm`, `manage-realm`, `view-clients`, `query-groups` (the realm partial export with clients, groups and roles needs the last two — without them Keycloak answers 403), each as a role mapping of the service-account user **and** as a client scope mapping (with `fullScopeAllowed: false`, a role missing from the scope mappings never reaches the token — `admin` included, else `ops admin … republish` gets 403); default scopes `basic` (the `sub` claim the kit needs), `roles`, `vijor-account`.
- **PUT replaces.** Every update the seed makes to an existing object (realm, client, user profile) is GET → modify → PUT of the **full** representation. A PUT with a partial body silently resets every omitted field (attributes, redirect URIs, binding overrides…). Do the same by hand.

## Portal MFA (D25, flow F6)
- Dev keeps passwords: the portal does not send `acr_values` while `PORTAL_MFA_ENFORCED=false` (default), so `default.acr.values=pwd` asks only for level 1 and the token has `acr = "pwd"`. The portal e2e suite is unaffected.
- With `PORTAL_MFA_ENFORCED=true` the portal requests `acr_values=mfa`: password (level 1), then OTP (level 2); the first time Keycloak shows "Configure OTP" (QR + manual key); the token has `acr = "mfa"`, which the portal middleware and every service's `portalAccountOf` require.
- Proof (Phase 7, scripted against the dev Keycloak): a throwaway customer without `acr_values` → `acr=pwd`; with `acr_values=mfa` → OTP setup page → `acr=mfa`; a second login with a wrong code is refused, the correct code (after waiting for the next 30-s period — Keycloak refuses a code already used in its period, critique M16) → `acr=mfa`; without `acr_values` again → `acr=pwd`; a `vijor-ops` client-credentials token has `realm_access.roles` containing `admin`. The same scripted login is in demo:phase7 step 12 and `apps/portal/e2e/mfa.spec.ts`.
- Scripted logins: the login form's `action` uses the realm's `frontendUrl` (`https://id.vijor.test` in dev) — rewrite the origin to the Keycloak you reach; after the password Keycloak answers 302 to `login-actions/required-action` (follow it) before the OTP setup page.

## Staff MFA (D26, production only)
The production realm's browser flow `vijor browser` asks for OTP only for users with the realm role `admin` (Condition - User Role). Not applied in dev (the e2e suites sign in as admin). Extending OTP to all staff is owner decision O9.

## Regenerating the production realm
After any change to the dev realm that production needs (always made by `seed-dev-users.sh`, never by hand):
```bash
bash infra/keycloak/seed-dev-users.sh
# partial export with the master admin (inside the remote shell, nothing printed)
set -a; . ./.env; set +a
T=$(curl -fsS -X POST http://localhost:8080/realms/master/protocol/openid-connect/token -d grant_type=password -d client_id=admin-cli \
     -d "username=$KEYCLOAK_ADMIN" -d "password=$KEYCLOAK_ADMIN_PASSWORD" | jq -r .access_token)
curl -fsS -X POST -H "Authorization: Bearer $T" \
  "http://localhost:8080/admin/realms/vijor/partial-export?exportClients=true&exportGroupsAndRoles=true" > /tmp/realm-export.json
node tools/ops/dist/cli.js realm-sanitize /tmp/realm-export.json infra/keycloak/realm-vijor.production.json   # 0 findings
rm -f /tmp/realm-export.json
node tools/ops/dist/cli.js secret-scan --files-from <(echo infra/keycloak/realm-vijor.production.json)
bash infra/keycloak/check-realm.sh      # needs the rebuilt image vijor/keycloak:<tag>
```
The sanitizer (contract §13.1.6) drops users, key providers and ids, keeps the ids of the flows bound by a client override rewritten to fixed UUIDs (`PORTAL_BROWSER_FLOW_ID …0701`, `VIJOR_BROWSER_FLOW_ID …0702`), replaces masked secrets by `${CLIENTES_SERVICE_SECRET}` / `${VIJOR_OPS_SECRET}` and dev URLs by `${ERP_URL}`, `${PORTAL_URL}`, `${TECNICO_URL}`, `${KEYCLOAK_URL}`, then applies the production overrides (password policy, brute force, sessions, events, SMTP `${KC_SMTP_*}`, OTP policy, `vijor browser`). The overrides rebuild the portal flow tree with the sub-flow aliases `portal forms` / `portal level 1` / `portal level 2` (dev: `level 1` / `level 2`): same shape, unique aliases in the realm. Service-account users are kept with their role mappings only (no human user is ever exported).

## Import check (`bash infra/keycloak/check-realm.sh`)
Starts `vijor-p7-kc-check` from `vijor/keycloak:p7` with `start-dev --import-realm --db=dev-mem` (H2 in memory, re-augments the optimized image: allow up to 300 s), `127.0.0.1:18081`, `--memory 1g`, dummy values for every placeholder; checks the realm settings, both flows, the portal client's **effective** browser flow alias (`portal browser`, i.e. the override id resolves), `vijor-ops` role and scope mappings and its token, no imported users; creates a throwaway admin user and confirms its first login asks to configure OTP; removes the container (trap). Runs only with `MemAvailable ≥ 1300 MB` and no JVM besides the dev Keycloak; otherwise exits 2 with `IMPORT CHECK SKIPPED (<reason>)`. Exit 1 = a check failed.

## Re-importing in dev
Delete the realm from the admin console (or `DELETE /admin/realms/vijor`), restart the container, run the seed again. Customers' portal users created by `clientes` are lost with the realm (dev data only).
