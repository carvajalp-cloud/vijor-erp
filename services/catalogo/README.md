# services/catalogo

The single source of plans, prices, add-ons, promotions, discount rules and **content flags** (the golden rule switch). The site, the quoter and billing read from here — a price changes in one place.

## API (`/api/v1`)
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/plans`, `/plans/:code` | public | active plans with the price in force |
| PUT | `/plans/:code` | admin | create/update; a price change opens a new price version |
| GET | `/promotions` | public | active promotions (cap, used, fallback price) |
| GET | `/flags` | public | content flags (promise → implemented?) |
| PUT | `/flags/:key` | admin | toggle a flag |
| GET | `/products`, `/products/:slug` | public | equipment catalogue (`?category=`), never with a price |
| PUT | `/products/:slug` | admin | create/update an item; emits `catalogo.producto.actualizado` |
| GET | `/openapi.json`, `/docs` | public | OpenAPI for `packages/sdk` |

Health: `GET /health/live`, `GET /health/ready` (outside `/api`).

## Events
Publishes `catalogo.plan.actualizado.v1`, `catalogo.addon.actualizado.v1`, `catalogo.promocion.actualizada.v1`, `catalogo.promocion.agotada.v1`, `catalogo.regla_descuento.actualizada.v1`, `catalogo.flag.cambiado.v1` (stream `VIJOR_CATALOGO`). Consumes `ventas.promocion.consumida.v1` (Phase 2).

## Data
Tables `plans`, `plan_prices` (history, never rewritten), `addons`, `promotions`, `discount_rules`, `content_flags` + the kit tables. Schema in `src/infrastructure/db/schema.ts`; migrations in `drizzle/` (`pnpm db:generate`), applied on boot.

## Run
```
cp .env.example .env            # dev values match the compose stack
pnpm --filter @vijor/catalogo db:generate   # after a schema change
pnpm --filter @vijor/catalogo db:seed       # the real catalogue of the brief
pnpm --filter @vijor/catalogo dev           # http://localhost:3010/api/v1/plans
pnpm --filter @vijor/catalogo test          # unit (domain) + integration (needs the stack)
```

The integration test shares the dev database and stream: stop the running service (port 3010) first and start it afterwards. It uses `test_`/`test-` codes, asserts outbox rows by subject and payload, relays its plan event (proof of the relay) and then deactivates that plan the same way, so no TEST plan stays active in ventas' read model, and marks every other row it wrote as published (N31).

## Rules (domain/pricing.ts, tested at the cent)
`priceAt` (version in force), `promotionAvailable` / `installationPrice` (free installation until the cap, then $200), `tax` (ITBMS 7 %, half-up), `monthlySupportFee` (+$15 per user above the plan).
