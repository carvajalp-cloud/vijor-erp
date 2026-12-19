## catalogo

| Subject | Payload (key fields) | Consumers | When |
|---|---|---|---|
| `catalogo.plan.actualizado` | planCode, type (soporte/internet), name, price, maxUsers, visitsIncluded, recommended, active, effectiveFrom | ventas, facturacion, web (revalidate) | plan or price saved |
| `catalogo.addon.actualizado` *(A1)* | addonCode (usuario_adicional, visita_adicional), name, price, active; A1 optional: billing? (mensual/unico; absent = mensual), effectiveFrom? (price history in `addon_prices`) | ventas (ADDON_RM with billing), facturacion, web | add-on or its price saved |
| `catalogo.promocion.actualizada` | promoCode, kind (instalacion_gratis), cap, used, startsAt, endsAt, active | web, ventas | promo saved or counter moved |
| `catalogo.promocion.agotada` | promoCode, exhaustedAt | web, ventas | used ≥ cap or endsAt passed |
| `catalogo.regla_descuento.actualizada` | ruleCode (combo_internet, sla_credit), kind, percent, conditions | facturacion (`facturacion-on-catalogo`: `discount_rule_rm`, informational `/status.comboRule` only; never used to price) *(P4)* | rule saved |
| `catalogo.flag.cambiado` | flagKey, implemented, module | web (revalidate) | content flag toggled |
| `catalogo.producto.actualizado` | slug, category, name, active | web (revalidate /catalogo) | equipment catalogue item saved (Phase 1) |

