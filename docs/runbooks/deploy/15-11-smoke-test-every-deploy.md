### 11. Smoke test (every deploy)

| # | Check | Expected |
|---|---|---|
| 1 | `bash infra/compose/vijor.sh <env> ps --format '{{.Service}} {{.Status}}'` | every long-running component `healthy` (integraciones included; no component is absent by default since Phase 8) |
| 2 | `curl -sI https://<apex>/` | 200, one `strict-transport-security`, one `content-security-policy`, no `server` |
| 3 | `curl -s -o /dev/null -w '%{http_code}' https://erp.<apex>/login` (same for `portal.`, `tecnico.`) | 200 |
| 4 | `curl -s https://id.<apex>/realms/vijor/.well-known/openid-configuration` | JSON with `"issuer":"https://id.<apex>/realms/vijor"` |
| 5 | `curl -s https://api.<apex>/healthz`; `curl -s -o /dev/null -w '%{http_code}' https://api.<apex>/anything` | `ok`; `404` |
| 6 | `curl -s -o /dev/null -w '%{http_code}' https://<apex>/metrics` and `https://erp.<apex>/api/catalogo/api/v1/plans` | `404`, `404` |
| 7 | Sign in to the ERP as the admin (OTP asked) and open Catálogo → flags | lock texts shown; every flag OFF on a first install |
| 8 | Site form with the real Turnstile widget | lead visible in the ERP pipeline |
| 9 | `bash infra/compose/vijor.sh <env> run --rm --no-deps ops verify --set latest --no-decrypt` (after the first nightly backup) | exit 0 |
| 10 | Send a test alert (`observability.md` "Test alert") — prod | e-mail (and WhatsApp when the template exists) arrives |
| 11 | **MFA smoke** (critique m13), only when `PORTAL_MFA_ENFORCED=true`: `curl -s https://portal.<apex>/login \| grep -c 'verificación en dos pasos'` | ≥ 1 (the `login.mfaAviso` text). Also clientes `/status.portalMfa` is `true` (`vijor.sh <env> exec -T clientes wget -qO- http://127.0.0.1:3000/api/v1/status`). Never switch the portal flag without switching the services' value in the same deploy: the variable is one line of the env file shared by portal and services, so clientes `/status.portalMfa` never opens the `m365_administrado` lock while the portal does not enforce |
| 12 | `nats` byte caps: `bash infra/compose/vijor.sh prod logs nats-init \| tail -20` | 11 streams created/exist with `STREAM_MAX_BYTES` |

#### MFA smoke

Run after every deploy that switches `PORTAL_MFA_ENFORCED` (go-live H5) and after a Keycloak realm change:

1. `curl -s https://portal.<apex>/login | grep -c 'verificación en dos pasos'` → ≥ 1 (the `login.mfaAviso` text).
2. `bash infra/compose/vijor.sh <env> exec -T clientes wget -qO- http://127.0.0.1:3000/api/v1/status` → `"portalMfa":true`
   (same for any other service's `/status` you check). Portal and services read the **same** env line; never switch
   one without the other.
3. Sign in to the portal with a test customer user: Keycloak asks for the password, then the OTP (or to configure it
   on first use). A token without `acr=mfa` gets `mfa_requerido` from the services.
4. `provision.sh --verify` still OK (flow `portal browser`, `acr.loa.map`).
5. Back to off (rollback): set `PORTAL_MFA_ENFORCED=false` and redeploy portal + services in the same run.

