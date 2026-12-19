## catalogo

```mermaid
erDiagram
  PLAN ||--o{ PLAN_PRICE : "price history"
  PLAN { uuid id PK  text code UK  text type "soporte|internet"  text name  int max_users  int visits_included  bool recommended  bool active  numeric itbms_rate }
  PLAN_PRICE { uuid id PK  uuid plan_id FK  numeric price  text currency  timestamptz effective_from  timestamptz effective_to }
  ADDON { uuid id PK  text code UK "usuario_adicional"  text name  numeric price }
  PROMOTION { uuid id PK  text code UK "instalacion_gratis"  text kind  int cap  int used  timestamptz starts_at  timestamptz ends_at  bool active  numeric fallback_price "200" }
  DISCOUNT_RULE { uuid id PK  text code UK "combo_internet|sla_credit"  text kind  numeric percent  jsonb conditions  numeric cap_percent  bool active }
  CONTENT_FLAG { uuid id PK  text key UK  text module  bool implemented  text note }
```

Notes: `PROMOTION.used` only moves through `ventas.promocion.consumida`; when `used >= cap` the service publishes `catalogo.promocion.agotada`. `CONTENT_FLAG` keys are the promise rows of the brief (`visita_gratis_2h`, `respuesta_remota_2h`, …).

`PLAN.visits_included` is catalogue data: Básico 1, Negocio 1, Empresa 2 on-site visits per month (owner amendment 2026-11-07, `src/seed.ts` and the live catalogue). It travels in `catalogo.plan.actualizado` to ventas, is snapshotted into each signed contract (`clientes` `CONTRACT.visits_included`, `ventas.contrato.firmado.visitsIncluded`) and from there into mesa's `CONTRACT_RM`, so a change never rewrites a signed contract; no code depends on the number.

Amendment A1 (migration `0002_*`, ADR-0011): `PLAN.description` (text, nullable; Conecta's "gestión de enlace por sede" description, shown in the ERP and returned by `GET /plans`); `ADDON.billing` (`mensual|unico`, default `mensual`: `usuario_adicional` is monthly, `visita_adicional` one-time); new `ADDON_PRICE { uuid id PK  uuid addon_id FK  numeric price  text currency  timestamptz effective_from  timestamptz effective_to }` — the add-on price history, versioned exactly like `PLAN_PRICE` (the seed back-fills the first version, so `usuario_adicional` reads 15.00 → 20.00); `PUT /addons/:code` opens a new version only when the price changes and refuses `effectiveFrom`. Prices v2 are new versions (Negocio 375.00, Empresa 550.00, extra user 20.00, extra visit 40.00); old versions are closed, never edited. Six new `CONTENT_FLAG` rows, all off: `precio_congelado_12m`, `salida_por_sla`, `respaldo_probado_mensual`, `aviso_incidentes_seguridad`, `visita_adicional_cotizada`, `mfa_cuentas`.

