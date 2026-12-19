# Data model per module

The diagrams are the Phase-0 proposal; the "Phase N refinements" paragraphs under a module record what was actually built (the authority is each service's `src/infrastructure/db/schema.ts` and its generated migrations in `services/<svc>/drizzle/`).

Phase 8 (ERP puro, 2026-11-10; ADR-0016): the **monitoring service and its database `vijor_monitoreo` are retired** (dropped by `infra/deploy/retire-monitoreo.sh` after a dump and the carrier/agent hand-over CSVs; its section below is kept as history); **new module `integraciones`** (database `vijor_integraciones`, migration `0000_*`); **mesa** gets one migration (RMM equipment rows → `retirado`, `equipment_serial_uq` ignores `retirado`, `asset_id`/`last_seen_at`/`equipment_asset_uq` dropped); **reportes** gets one migration (the four RMM read models dropped, `technical_report_rm` added); clientes, notificaciones and catalogo change data only (TS enum `netops`, retired template rows, flag `module`), no migration. Migrations were generated offline (`drizzle-kit generate` needs no database).

Phase 7 (production preparation, 2026-11-08; ADR-0015): **no schema change and no migration in any service**; notificaciones' two operation-alert templates are seed rows, and `tools/ops` has no database (backups are `pg_dump -Fc` per database, restored into temporary `drill_*` databases by the drill).

One Postgres 16 instance, **one database and one role per module** (`vijor_catalogo` / role `catalogo`, …); a role can only connect to its own database. No module ever reads another module's tables — what it needs from others arrives as events and is stored locally as a *read model* (marked `RM` below).

Columns every business table has (omitted from the diagrams): `tenant_id text not null default 'vijor'`, `created_at`, `updated_at` (timestamptz), and on mutable records `created_by`, `updated_by` (Keycloak subject or `system`). Every database also has:

- `outbox` — `id, type, version, occurred_at, correlation_id, causation_id, payload jsonb, published_at` (ADR-0004)
- `inbox` — `event_id PK, type, received_at, processed_at` (idempotent consumption)
- `webhook_inbox` — `source, external_id, received_at, processed_at, payload` (idempotent webhooks)
- `audit_log` — `actor, action, entity, entity_id, before jsonb, after jsonb, at, ip`

Money: `numeric(12,2)` + `currency` (`USD`). Prices and tax are **snapshotted** into quotes, contracts and invoices; a later price change never rewrites history.

---

> Este documento está partido por secciones en `data-model/` (19-12-2026, sin cambios de contenido). Lee solo la sección que necesitas.

- [catalogo](data-model/01-catalogo.md) (2 KB)
- [ventas](data-model/02-ventas.md) (4 KB)
- [clientes](data-model/03-clientes.md) (6 KB)
- [mesa](data-model/04-mesa.md) (14 KB)
- [monitoreo — retired in Phase 8 (history)](data-model/05-monitoreo-retired-in-phase-8-history.md) (6 KB)
- [integraciones *(Phase 8, ADR-0016)*](data-model/06-integraciones-phase-8-adr-0016.md) (4 KB)
- [notificaciones](data-model/07-notificaciones.md) (3 KB)
- [facturacion](data-model/08-facturacion.md) (7 KB)
- [contabilidad](data-model/09-contabilidad.md) (5 KB)
- [mercadeo](data-model/10-mercadeo.md) (5 KB)
- [reportes](data-model/11-reportes.md) (7 KB)
