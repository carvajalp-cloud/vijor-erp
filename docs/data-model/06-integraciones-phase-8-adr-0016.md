## integraciones *(Phase 8, ADR-0016)*

Database `vijor_integraciones`, role `integraciones`, migration `0000_*` (generated offline), port 3014, stream `VIJOR_INTEGRACIONES`. The only module that talks to Vijor NetOps. Every table has the `common` columns; kit tables `outbox`, `inbox` (+ `webhook_inbox`, `audit_log` of the kit) as in the other services. Authority: `services/integraciones/src/infrastructure/db/schema.ts`.

```mermaid
erDiagram
  ACCOUNT_RM ||--|| CUSTOMER_SYNC : "snapshot pushed to NetOps"
  ACCOUNT_RM ||--o{ NETOPS_TICKETS : ""
  ACCOUNT_RM ||--o{ USAGE_REPORTS : ""
  ACCOUNT_RM ||--o{ ACCESS_RECORDS : ""
  ACCOUNT_RM ||--o{ CARRIER_CLAIMS : ""
  ACCOUNT_RM ||--o{ TECHNICAL_REPORTS : ""
  ACCOUNT_RM { uuid account_id PK  text company  text ruc  text dv  text status "activo|suspendido|cancelado"  text whatsapp  jsonb contacts "{name, role?, phone?, email?} only"  jsonb sites "{siteId, name, address}"  jsonb contracts "{contractId, kind, status, sites[], startAt, endAt, effectiveEndAt, withinGuarantee}"  timestamptz last_event_at }
  CUSTOMER_SYNC { uuid account_id PK  jsonb snapshot "NetopsCustomer"  text hash "sha256 without updatedAt"  text pushed_hash  text status "pendiente|enviado|error"  int attempts  timestamptz next_attempt_at  timestamptz pushed_at  text last_error  int last_http_status  timestamptz recompute_at }
  WEBHOOK_DELIVERIES { uuid id PK  text delivery_id "UK with tenant"  text event  text status "procesado|pendiente|descartado|ignorado|rechazado"  text outcome  jsonb payload  timestamptz received_at  timestamptz signed_at  int attempts  timestamptz next_attempt_at  timestamptz processed_at  text last_error  bool simulated }
  NETOPS_TICKETS { text external_id PK  uuid ticket_id UK "pre-allocated mesa id"  uuid account_id  uuid site_id  text kind  text severity  text title  timestamptz started_at  text status "abierto|resuelto"  timestamptz resolved_at  timestamptz last_update_at  bool simulated }
  USAGE_REPORTS { uuid id PK  uuid account_id  text period "UK with account"  int users_counted  int devices_counted  int servers  text detail_url  int revision  text last_delivery_id  timestamptz received_at }
  ACCESS_RECORDS { text access_id PK "netops:<id> | netops-delivery:<delivery>"  uuid account_id  timestamptz at  text technician_id  text technician_name  text device  text action  text action_raw }
  CARRIER_CLAIMS { uuid id PK  uuid account_id  uuid site_id  text claim_number  bool credit_requested  text netops_ticket_id  bool noted  timestamptz received_at }
  TECHNICAL_REPORTS { uuid account_id PK  text period PK  text url  timestamptz published_at }
  NETOPS_STATUS { text id PK "netops"  text source "webhook|poll|simulador"  jsonb controls "{key, active, real, since}"  jsonb sources  jsonb unmonitored_site_ids  timestamptz reported_at }
  SIM_NETOPS_CUSTOMERS { uuid account_id PK  jsonb body  text hash  int puts  timestamptz last_put_at }
```

- Indexes: `customer_sync (status, next_attempt_at)` and `(recompute_at)`; unique `webhook_deliveries (tenant_id, delivery_id)` plus `(status, next_attempt_at)` and `(received_at)`; unique `netops_tickets (ticket_id)`, `(account_id, status)`; unique `usage_reports (account_id, period)`; `access_records (account_id, at)`; unique `carrier_claims (account_id, site_id, claim_number, credit_requested)`.
- `ACCOUNT_RM` is fed by `integraciones-on-clientes` (`cuenta.creada|actualizada`, `contrato.activado|cancelado|renovado|por_vencer`) with a `last_event_at` guard and a per-contract merge (a cancellation stores `withinGuarantee`/`effectiveEndAt`, a renewal `endAt`); contacts are built field by field, so `temporaryPassword`, `keycloakUserIds` and `portalAccess` are never stored.
- `CUSTOMER_SYNC` is written inside the consumer transaction (status `pendiente`, due now, only when the hash changed); the HTTP `PUT` happens in the push loop, never inside a transaction. `recompute_at` = the earliest future `effectiveEndAt` of a contract cancelled outside the guarantee: the recompute loop rebuilds the snapshot then (time-driven ends without a clientes event).
- `WEBHOOK_DELIVERIES` keeps every signed delivery (not the 401s), its outcome for duplicate replays (`rechazado` keeps its issues in `last_error`), and is purged after 90 days (payloads may contain names). `pendiente` rows are retried every minute (10 attempts), then every 10 minutes, and become `descartado` after `NETOPS_DELIVERY_RETRY_HOURS` (24).
- `NETOPS_STATUS` (one row) backs `GET /api/v1/controls` and the content-flag locks; stale after `NETOPS_CONTROLS_STALE_HOURS` (24); the simulator always stores `real: false`.
- `SIM_NETOPS_CUSTOMERS` is written only by the simulated client in dev/test (what "NetOps received"); in staging/prod the simulated client only logs `{accountId, hash}`.
- Not stored: carrier data (NetOps owns it since the hand-over), credentials, money.

