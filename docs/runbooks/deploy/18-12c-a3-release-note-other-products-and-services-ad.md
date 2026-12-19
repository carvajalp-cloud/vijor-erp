### 12c. A3 release note — other products and services (ADR-0017)

No migration in any service (every kind and source column is plain `text`). `@vijor/events` changed (contract kind
`productos`, invoice line source `productos`, `priceTerms.items`), so every image built from a package that depends on
it is rebuilt: catalogo, clientes, contabilidad, facturacion, integraciones, mercadeo, mesa, notificaciones, reportes,
ventas (and service-kit inside them); apps erp and web changed. portal and tecnico did not change.

Order (consumers first; an old consumer would dead-letter `productos`):
1. mesa, integraciones, reportes, mercadeo, notificaciones, catalogo (any order; catalogo only for the events package).
2. contabilidad — on boot the chart upgrade adds account 4106 and the role `ingreso_productos`; check
   `GET /api/v1/status` → `unmappedRoles: []` (if 4106 was already used by the accountant, map the role by hand in
   «Plan de cuentas» before facturacion bills a product line).
3. clientes (consumer of ventas, producer of kind `productos`).
4. facturacion (consumer of clientes, producer of line source `productos`; after contabilidad, notificaciones,
   reportes and mercadeo).
5. ventas (producer of `priceTerms.items` and template 2026-11-A3) — last of the services.
6. apps: erp, then web.
No seed and no republish is needed. Smoke: ERP preview of a quote with one «Computadoras» line (one-time and monthly
parts shown apart), `dlq.*` empty after 30 minutes.

