---
paths:
  - "services/**"
  - "apps/erp/**"
  - "packages/**"
  - "tools/ops/**"
---
# Reglas comunes de los servicios y del ERP (fase 2) y pruebas.

Movido tal cual desde el CLAUDE.md anterior (19-12-2026). Texto técnico en inglés. **Histórico**: menciona el servidor de Azure, el WSL y «staging/prod no desplegados»; si algo choca con `CLAUDE.md` o con `/desplegar`, mandan esos.

## Phase 2 specifics (ventas, clientes, notificaciones, apps/erp)
- Read models are fed by events only (`ventas` ← `catalogo.*`, `notificaciones` ← `ventas.lead.*` / `clientes.cuenta.creada`); `POST /api/v1/admin/republish` in catalogo (or its seed) rebuilds them. Never call another service's API to "fetch" data.
- Money paths: `services/ventas/src/domain/quote.ts` is the only place that computes a quote; PDFs are HTML in `src/infrastructure/pdf/*.html.ts` → Gotenberg → Garage bucket `contratos`.
- Outbound messages are queued in a `messages` row inside the consumer's transaction and sent by the dispatcher after commit; adapters honour `WHATSAPP_MODE` / `EMAIL_MODE` (`simulated` outside prod until credentials exist).
- Onboarding is `clientes` consuming `ventas.contrato.firmado`; portal users are created through the kit's `KeycloakAdminClient` (`KEYCLOAK_ADMIN_MODE=simulated` in tests).
- apps/erp: server components + server actions call services with the session token (`src/lib/api.ts`, `src/lib/actions.ts`); no business rules in the UI. Ports: clientes 3012 · notificaciones 3015 · erp 3101.
- Scheduled work goes through `JobsService` (BullMQ): `define` the handler, then `schedule`/`every`; handlers are idempotent.
- Keycloak: after any realm import run `bash infra/keycloak/seed-dev-users.sh` (client scope `vijor-account`, service-account scope mappings for `clientes-service`, user-profile attribute `accountId`, dev users); see `infra/keycloak/README.md` for the traps (built-in scopes, `fullScopeAllowed`, PUT = replace).

## Testing
- `pnpm test` (Vitest unit + Supertest API) must be green before any commit on a phase branch; the Playwright suites (`pnpm e2e`, `pnpm e2e:erp`, `pnpm e2e:tecnico`, `pnpm e2e:portal`, in the official container) before a phase is declared done.
- Business rules (SLA, prices, discounts, proration, guarantee, visits) live in `domain/` with ≥ 90 % line coverage.
- `tools/ops`: `src/domain` has the same coverage gate (`corepack pnpm --filter @vijor/ops exec vitest run src/domain --coverage`, 90/85); its integration tests (`test/*.int.test.ts`, dev stack, `/tmp`, Azurite) run only with `corepack pnpm --filter @vijor/ops test:int` under the lock — plain `test` excludes them.
