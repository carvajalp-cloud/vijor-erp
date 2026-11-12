# services/catalogo

The single source of plans, prices, add-ons, promotions, discount rules and **content flags** (the golden rule switch). The site, the quoter and billing read from here — a price changes in one place.

## API (`/api/v1`)
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/plans`, `/plans/:code` | public | active plans with the price in force and their `description` (A1) |
| PUT | `/plans/:code` | admin | create/update; a price change opens a new price version; `description` omitted = unchanged, `null` clears |
| GET | `/addons` | public | active add-ons with the price in force and `billing` (`mensual` \| `unico`) (A1) |
| PUT | `/addons/:code` | admin | create/update an add-on `{name, price, billing, active}`; a price change closes the open version and opens one from now; no `effectiveFrom` (refused) (A1) |
| GET | `/promotions` | public | active promotions (cap, used, fallback price) |
| GET | `/flags` | public | content flags (promise → implemented?) |
| PUT | `/flags/:key` | admin | toggle a flag |
| GET | `/products`, `/products/:slug` | public | equipment catalogue (`?category=`), never with a price |
| PUT | `/products/:slug` | admin | create/update an item; emits `catalogo.producto.actualizado` |
| GET | `/openapi.json`, `/docs` | public | OpenAPI for `packages/sdk` |

Health: `GET /health/live`, `GET /health/ready` (outside `/api`).

## Events
Publishes `catalogo.plan.actualizado.v1`, `catalogo.addon.actualizado.v1` (A1: + `billing`, `effectiveFrom`), `catalogo.promocion.actualizada.v1`, `catalogo.promocion.agotada.v1`, `catalogo.regla_descuento.actualizada.v1`, `catalogo.flag.cambiado.v1` (stream `VIJOR_CATALOGO`). Consumes `ventas.promocion.consumida.v1` (Phase 2).

## Data
Tables `plans` (+ `description`, A1), `plan_prices` (history, never rewritten), `addons` (+ `billing`, default `mensual`; `price` mirrors the open version), `addon_prices` (add-on price history, same shape as `plan_prices`, A1), `promotions`, `discount_rules`, `content_flags` + the kit tables. Schema in `src/infrastructure/db/schema.ts`; migrations in `drizzle/` (`pnpm db:generate`), applied on boot.

## Run
```
cp .env.example .env            # dev values match the compose stack
pnpm --filter @vijor/catalogo db:generate   # after a schema change
pnpm --filter @vijor/catalogo db:seed       # the real catalogue of the brief (reads ./.env when present; real env vars win)
pnpm --filter @vijor/catalogo dev           # http://localhost:3010/api/v1/plans
pnpm --filter @vijor/catalogo test          # unit (domain) + integration (needs the stack)
```

The integration test shares the dev database and stream: stop the running service (port 3010) first and start it afterwards. It uses `test_`/`test-` codes, asserts outbox rows by subject and payload, relays its plan event (proof of the relay) and then deactivates that plan the same way, so no TEST plan stays active in ventas' read model, and marks every other row it wrote as published (N31).

## Rules (domain/pricing.ts, tested at the cent)
`priceAt` (version in force), `promotionAvailable` / `installationPrice` (free installation until the cap, then the fallback price), `tax` (ITBMS 7 %, half-up), `monthlySupportFee` (+ the add-on price per user above the plan).

## Seed (Amendment A1)
Prices change only through new versions from the moment the seed runs (never future-dated, never rewritten). Plans: inserted when missing, price versioned when the open version differs; Conecta's name and description are upgraded once, only while its stored name is the legacy one. Add-ons: inserted when missing; one without history gets a first version back-filled from its stored price and creation time; then a different seed price closes it and opens a new one; `billing` of an existing row moves only from the default `mensual` to the seed's `unico`. New content flags are inserted OFF and never switched by the seed. Phase 8 (ADR-0016): the seed moves the `module` of the 6 flags whose control is now Vijor NetOps' (`monitoreo_antivirus`, `respaldo_nube`, `respaldo_probado_mensual`, `internet_lo_resolvemos`, `confidencialidad_bitacora`, `usuario_adicional_automatico`) from `monitoreo`/`facturacion` to `integraciones` (only `module`, `updated_by`, `updated_at`; idempotent; `implemented` untouched; `reporte_mensual` stays `reportes`); the ERP locks them on integraciones `GET /controls`. A later seed run reverts a plan or add-on price edited in the ERP to the seed value (known behaviour).
