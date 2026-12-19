### 8. Keycloak after the first start

Post-import steps (staging, then production):

```bash
bash infra/keycloak/provision.sh            # prints the checklist (needs nothing, changes nothing)
# read-only checks; KEYCLOAK_URL and VIJOR_OPS_SECRET come from .env.<env> (never printed):
set -a; . <path to a copy of .env.<env>>; set +a; KEYCLOAK_URL=https://id.<apex> bash infra/keycloak/provision.sh --verify
```

Tick each checklist line in `go-live-checklist.md`; the `vijor-ops` secret rotation is `credential-rotation.md` S7;
after switching `PORTAL_MFA_ENFORCED` run the "MFA smoke" (Step 11).

1. Sign in to `https://id.<apex>/admin/` (only from an allow-listed IP) with the bootstrap admin (`KEYCLOAK_ADMIN` /
   `KEYCLOAK_ADMIN_PASSWORD`, S6). Create a personal admin in the **master** realm with OTP; sign out; sign in with it;
   delete the bootstrap user. Remove `KEYCLOAK_ADMIN_PASSWORD` from the env file afterwards (replace it by a new
   random value: it is used only when the master realm is empty).
2. Realm `vijor` → Realm settings → Email → **Test connection** (SMTP relay, port 587).
3. Create the first staff user with realm role `admin`: its first sign-in must ask to configure OTP (flow
   `vijor browser`, D26). Other staff roles: password only unless O9 says otherwise.
4. Clients → `vijor-ops` and `clientes-service` → Credentials: either the secret equals `VIJOR_OPS_SECRET` /
   `CLIENTES_SERVICE_SECRET` of the env file (the import used them), or regenerate and update the env file
   (`credential-rotation.md` S7).
5. Read-only verification, from a machine with Node 22 and a checkout (build host or workstation):
   `set -a; . <path to a copy of the env file>; set +a; KEYCLOAK_URL=https://id.<apex> ENV_NAME=prod bash infra/keycloak/provision.sh --verify`
   (prints OK/FAIL lines, never values; delete the copy of the env file afterwards).

