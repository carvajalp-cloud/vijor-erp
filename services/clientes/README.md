# services/clientes

The source of truth of **who is a customer of what** (data-model.md § clientes): accounts, contacts, sites, contracts and the portal users in Keycloak. Nothing here is created by hand: a signed contract in ventas onboards the customer automatically (brief §5).

## Flow
`ventas.contrato.firmado` → account (new, or existing by RUC) + contacts (portal users in Keycloak: role `cliente`, attribute `accountId`, temporary password with forced change) + sites + one contract per kind (`soporte`, `internet`) → `clientes.contrato.activado` per contract (soporte, then internet; since Phase 3 it also carries `number`, `planName` and `sites` — the site names of an internet contract, `[]` for support) and, for a new account only, `clientes.cuenta.creada` (with the temporary passwords for the welcome message, once). For an **existing** account the same transaction emits `clientes.cuenta.actualizada {reason "contrato_nuevo"}` instead, so new contacts, sites and the contract list reach the read models (trap #47); an account that had been `cancelado` becomes `activo` again (a `suspendido` account stays suspended: billing lifts it). Idempotent on redelivery (unique sales contract id per kind). Events caused by an event carry its `correlationId` and `causationId`.

## Account snapshots — `clientes.cuenta.actualizada.v1` (Phase 3)
One event = the whole account: identity, contacts mapped field by field **without credentials** (never `keycloakUserId`, `keycloakUserIds` or a password), sites, every contract (`contractId`, `number`, `kind`, plan, users, visits, SLA, sites, dates, `status`, `effectiveEndAt`) and the account `status`. Consumers (mesa, monitoreo, notificaciones) upsert their read models with it; nobody sends a welcome on it. It is emitted:
- `reason "contrato_nuevo"`: a new contract for an existing account (above);
- `reason "estado"`: the account became `cancelado` because no contract binds it any more — `POST /contracts/:id/cancel` inside the 30-day guarantee of its last contract in force (effective at once), or the daily pass once the term of a cancellation outside the guarantee is over (ex-customers stop matching as customers, trap #45). A customer who cancels outside the guarantee keeps an `activo` account, and with it the service in mesa, monitoreo and notificaciones (they gate on the account status: N14, N36), until the effective end;
- `reason "republish"`: `POST /api/v1/admin/republish` (admin) — one event per account, in account-id order, 50 accounts per transaction, all with `occurredAt` = the request instant, so a consumer's `last_event_at` guard keeps any newer change. Use it after a lost read model or for accounts older than the 30-day stream retention (runbook §5d). `cuenta.creada` is never re-emitted.

Writers of a snapshot lock the account's contract rows first and then the account row (onboarding of an existing account, cancellation, the daily account-closing pass, republish), so they serialize without deadlocks and a snapshot never misses a change committed concurrently. A stored row that cannot be represented is logged (`error`) and skipped; it never blocks an onboarding, a cancellation or a republish batch.

## User counts (Phase 3, REQ-14)
`monitoreo.conteo_equipos.mensual.v1` (durable `clientes-on-monitoreo`; a first start replays up to 30 days, absorbed by the idempotent upsert) → `applyDeviceCount`: the newest support contract active now (open status, started, not past its effective end) carries the count → upsert `contract_user_counts (contract_id, period)` with an app-side uuid v7, `counted`, `billed = max(contracted users, counted)` (`src/domain/user-count.ts`), `source "rmm"`. When `counted > users` and the period is new or its counted value changed → `clientes.usuarios.actualizados.v1 {accountId, contractId, period, users: counted, contractedUsers, billedUsers, source "rmm_count"}` (billing charges the extra users in Phase 4). An account without an active support contract records nothing (`info` log). The same count twice publishes once.

## Lifecycle (`src/domain/lifecycle.ts`, tested)
12-month term; `clientes.contrato.por_vencer` 60 days before the end (once); automatic renewal at the end of term (`clientes.contrato.renovado`) unless cancelled; cancellation (`POST /contracts/:id/cancel`) ends immediately and flags `withinGuarantee` when it happens within 30 days of the start (billing issues the credit), otherwise at the end of the term. `renovado` and `por_vencer` contracts are still open. A contract is **in force** while its status is open, or while a cancellation outside the guarantee has not reached its effective end (`inForceAt`, the same reading mesa applies to a cancelled contract, trap #46); the account becomes `cancelado` only when none of its contracts is in force (`serviceEnded`). The daily pass (notices, renewals, then `closeEndedAccounts`: accounts whose last contract in force reached its effective end → `cancelado` + `cuenta.actualizada {reason "estado"}`) runs at 06:15 Panamá through BullMQ (`contracts-daily`) and can be triggered with `POST /jobs/lifecycle` (`{ notices, renewals, closedAccounts }`). A1 (§5.7): `clientes.contrato.por_vencer` also carries `number`, `kind`, `termMonths` and `autoRenew`, and notificaciones sends the renewal notice once per contract number (clause b). `dailyLifecycle(now, { contractId })` limits the pass to one contract and its account.

## API (Keycloak roles)
- `GET /accounts[?status]`, `GET /accounts/:id` (contacts, sites, contracts) — admin, ventas, coordinador, contador, tecnico
- `GET /accounts/:id/user-counts` — admin, ventas, coordinador, contador: `{ contractId, period, counted, billed, source, approved, createdAt }[]`, newest period first; 404 `account_unknown`
- `GET /contracts[?status]` — admin, ventas, coordinador, contador
- `POST /contracts/:id/cancel`, `POST /jobs/lifecycle` — admin
- `POST /admin/republish` — admin, 200 `{ accounts: number }`
- `POST /dev/jobs/lifecycle {at, contractId}` — public, only with `ENV_NAME` dev|test (403 `dev_only` otherwise; 400 on an invalid body): runs the daily pass for that contract (and its account) as if it were `at` → `{ notices, renewals, closedAccounts }` (`pnpm demo:a1` step 8).
- `GET /dev/outbox?subject=&limit=` — admin, and only with `ENV_NAME` dev|test (403 `dev_only` otherwise): recent outbox rows `{ id, subject, occurredAt, publishedAt, payload }`, newest first, **only** `clientes.usuarios.actualizados.v1` (any other subject → 403 `forbidden_field`: account events carry contacts and one-time passwords). Used by the Phase-3 demo.

## Events
Produces `clientes.cuenta.creada.v1`, `clientes.cuenta.actualizada.v1`, `clientes.contrato.activado.v1`, `clientes.contrato.por_vencer.v1`, `clientes.contrato.renovado.v1`, `clientes.contrato.cancelado.v1`, `clientes.usuarios.actualizados.v1` (stream `VIJOR_CLIENTES`). Consumes `ventas.contrato.firmado.v1` (durable `clientes-on-ventas`) and `monitoreo.conteo_equipos.mensual.v1` (durable `clientes-on-monitoreo`); the integration test asserts exactly these two subjects.

## Env
`KEYCLOAK_URL`, `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID=clientes-service`, `KEYCLOAK_CLIENT_SECRET` (the service account needs `manage-users`, `view-users` of `realm-management` — `infra/keycloak/seed-dev-users.sh` grants them in dev), `KEYCLOAK_ADMIN_MODE=real|simulated`, `REDIS_URL` for the daily job. No new variable in Phase 3.

## Run
```
cp .env.example .env   # set KEYCLOAK_CLIENT_SECRET from the root .env (CLIENTES_SERVICE_SECRET) and REDIS_URL
pnpm --filter @vijor/clientes db:generate
pnpm --filter @vijor/clientes dev    # http://localhost:3012/api/v1/docs
pnpm --filter @vijor/clientes test   # Keycloak simulated
```

Tests: `src/**/*.test.ts` (lifecycle, user counts, snapshot mapping) and `test/*.int.test.ts` against the dev database (`clientes.int.test.ts` onboarding/lifecycle/cancellation, `usage.int.test.ts` K1 user counts, K2 snapshots/republish and K3 cancellations outside the guarantee, the daily account-closing pass and concurrent cancellations). Stop the running service (port 3012) before the integration tests and start it afterwards: they share its database and outbox, use `TEST ` data, assert outbox rows by subject and payload, and mark every row they wrote as published so nothing leaks through the relay (N31). Files run one at a time (`fileParallelism: false`).
