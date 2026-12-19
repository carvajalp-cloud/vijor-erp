# Events catalogue (v1)

The shared vocabulary of the system. Implemented as Zod schemas in `packages/events`; every event is wrapped in the envelope below. Subjects are `<module>.<entity>.<event>.v1`; a breaking payload change bumps the version (`.v2`) and the old subject keeps being published for one release (ADR-0003).

**Status (Phase 8, 2026-11-10; ADR-0016): 74 events** in `packages/events/src/{catalogo,ventas,clientes,mesa,integraciones,notificaciones,facturacion,reportes,contabilidad,mercadeo,common}.ts` (catalogo 7, ventas 11, clientes 9, mesa 17, notificaciones 5, facturacion 12, reportes 2, contabilidad 3, mercadeo 2, **integraciones 6**). Phase 8 **removed the 12 `monitoreo.*` subjects** (the monitoring service left the ERP for Vijor NetOps; no compatibility window: producer and consumers left in the same release and the retire procedure drained the lag first), added the six `integraciones.*` subjects, the enum value `netops_count` of `clientes.usuarios.actualizados.source` and the optional `technicalReport` of `reportes.reporte_mensual.generado`. The envelope's producer value `monitoreo` is **kept** (historical) so stored dead letters still parse. Rows marked *(P8)* say what changed; the history below keeps the Phase ≤ 7 wording.

Phase 7 (production preparation, 2026-11-08; ADR-0015) adds **no event and changes no payload** (still 80; operation alerts travel by HTTP from Alertmanager to notificaciones `POST /api/v1/ops/alerts`, never by NATS).

Status (Phase 6, 2026-11-08; ADR-0014): **80** events are implemented in `packages/events/src/{catalogo,ventas,clientes,mesa,monitoreo,notificaciones,facturacion,reportes,contabilidad,mercadeo,common}.ts` (catalogo 7, ventas 11, clientes 9, mesa 17, monitoreo 12, notificaciones 5, facturacion 12, reportes 2, contabilidad 3, mercadeo 2). Phase 6 added `contabilidad.asiento.pendiente`, `contabilidad.periodo.cerrado`, `contabilidad.periodo.reabierto`, `mercadeo.mensaje.solicitado`, `mercadeo.consentimiento.cambiado` and `notificaciones.preferencia.cambiada`, the optional `attribution.{clickIdKind, at, firstTouch}` of `ventas.lead.creado` and the optional `correlation.sendId` of notificaciones messages; rows marked *(P6)* say what changed. Before Phase 6 (Phase 5, 2026-11-07; ADR-0013): **74** events are implemented in `packages/events/src/{catalogo,ventas,clientes,mesa,monitoreo,notificaciones,facturacion,reportes,common}.ts` (catalogo 7, ventas 11, clientes 9, mesa 17, monitoreo 12, notificaciones 4, facturacion 12, reportes 2). Phase 5 added the five `<module>.consulta.registrada` access events (one shared payload, `customerDataAccessSchema` in `common.ts`), `clientes.microsoft.usuario_cambiado`, `reportes.reporte_mensual.generado` / `.fallido`, the optional `correlation.reportId` of notificaciones messages and the optional `invoiceBalanceAfter` of `facturacion.nota_credito.emitida`; rows marked *(P5)* say what changed. Before Phase 5 (Phase 4, ADR-0012): 66 events (catalogo 7, ventas 11, clientes 7, mesa 16, monitoreo 11, notificaciones 3, facturacion 11). Phase 4 added the 11 `facturacion.*` subjects below and optional fields on `clientes.contrato.activado` / `cancelado`, `ventas.cotizacion.*` (`extraVisit.unitPrice`) and the notificaciones message correlation; rows marked *(P4)* say what changed. Before Phase 4 (amendment A1, ADR-0011): 55 events and validated by `events.test.ts` (one sample payload per new or changed subject, the Phase-2/Phase-3 payloads, and `A1_SAMPLES` for the 13 subjects A1 adds or changes). A1 added `mesa.incidente_seguridad.aviso`, `mesa.visita_extra.anulada` and `ventas.visita_extra.rechazada`, optional fields on ten existing events and the ticket kind `incidente_seguridad`; rows marked *(A1)* say what changed. Rows marked *(planned)* belong to later phases and are not in the package yet. `?` marks an optional field.

> Este documento está partido por secciones en `events-catalog/` (19-12-2026, sin cambios de contenido). Lee solo la sección que necesitas.

- [Envelope](events-catalog/01-envelope.md) (0 KB)
- [Rules (Phase 3)](events-catalog/02-rules-phase-3.md) (2 KB)
- [Rules added by amendment A1 (consumer first)](events-catalog/03-rules-added-by-amendment-a1-consumer-first.md) (1 KB)
- [Rules added by Phase 4 (billing, ADR-0012)](events-catalog/04-rules-added-by-phase-4-billing-adr-0012.md) (2 KB)
- [Rules added by Phase 5 (portal + reportes, ADR-0013)](events-catalog/05-rules-added-by-phase-5-portal-reportes-adr-0013.md) (2 KB)
- [Rules added by Phase 6 (contabilidad + mercadeo, ADR-0014)](events-catalog/06-rules-added-by-phase-6-contabilidad-mercadeo-adr-0.md) (2 KB)
- [Rules added by Phase 8 (ERP puro, ADR-0016)](events-catalog/07-rules-added-by-phase-8-erp-puro-adr-0016.md) (2 KB)
- [catalogo](events-catalog/08-catalogo.md) (1 KB)
- [ventas](events-catalog/09-ventas.md) (4 KB)
- [clientes (source of truth)](events-catalog/10-clientes-source-of-truth.md) (6 KB)
- [mesa](events-catalog/11-mesa.md) (8 KB)
- [integraciones *(Phase 8, ADR-0016)*](events-catalog/12-integraciones-phase-8-adr-0016.md) (3 KB)
- [monitoreo — retired in Phase 8](events-catalog/13-monitoreo-retired-in-phase-8.md) (1 KB)
- [notificaciones](events-catalog/14-notificaciones.md) (2 KB)
- [facturacion *(Phase 4)*](events-catalog/15-facturacion-phase-4.md) (6 KB)
- [reportes *(Phase 5)*](events-catalog/16-reportes-phase-5.md) (2 KB)
- [contabilidad *(Phase 6)*](events-catalog/17-contabilidad-phase-6.md) (1 KB)
- [mercadeo *(Phase 6)*](events-catalog/18-mercadeo-phase-6.md) (2 KB)
- [Inbound webhooks (not events, but the same idempotency rule)](events-catalog/19-inbound-webhooks-not-events-but-the-same-idempoten.md) (1 KB)
