# services/clientes

The source of truth of **who is a customer of what** (data-model.md § clientes): accounts, contacts, sites, contracts and the portal users in Keycloak. Nothing here is created by hand: a signed contract in ventas onboards the customer automatically (brief §5).

## Flow
`ventas.contrato.firmado` → account (new, or existing by RUC) + contacts (portal users in Keycloak: role `cliente`, attribute `accountId`, temporary password with forced change) + sites + one contract per kind (`soporte`, `internet`) → `clientes.cuenta.creada` (with the temporary passwords for the welcome message, once) and `clientes.contrato.activado` per contract. Idempotent on redelivery (unique sales contract id per kind).

## Lifecycle (`src/domain/lifecycle.ts`, tested)
12-month term; `clientes.contrato.por_vencer` 60 days before the end (once); automatic renewal at the end of term (`clientes.contrato.renovado`) unless cancelled; cancellation (`POST /contracts/:id/cancel`) ends immediately and flags `withinGuarantee` when it happens within 30 days of the start (billing issues the credit), otherwise at the end of the term. The daily pass runs at 06:15 Panamá through BullMQ (`contracts-daily`) and can be triggered with `POST /jobs/lifecycle`.

## API (Keycloak roles)
`GET /accounts[?status]`, `GET /accounts/:id` (contacts, sites, contracts), `GET /contracts[?status]`, `POST /contracts/:id/cancel` (admin), `POST /jobs/lifecycle` (admin).

## Env
`KEYCLOAK_URL`, `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID=clientes-service`, `KEYCLOAK_CLIENT_SECRET` (the service account needs `manage-users`, `view-users` of `realm-management` — `infra/keycloak/seed-dev-users.sh` grants them in dev), `KEYCLOAK_ADMIN_MODE=real|simulated`, `REDIS_URL` for the daily job.

## Run
```
cp .env.example .env   # set KEYCLOAK_CLIENT_SECRET from the root .env (CLIENTES_SERVICE_SECRET) and REDIS_URL
pnpm --filter @vijor/clientes db:generate
pnpm --filter @vijor/clientes dev    # http://localhost:3012/api/v1/docs
pnpm --filter @vijor/clientes test   # Keycloak simulated
```
