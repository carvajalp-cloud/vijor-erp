## Rules added by amendment A1 (consumer first)

- **A v1 payload only gains optional fields.** Phase-2/Phase-3 payloads of every changed subject still parse and round-trip unchanged (tested).
- **An added enum value, or an optional field whose presence changes what a consumer does, is deployed consumer first.** A consumer on the old build dead-letters an unknown enum value (`packages/service-kit/src/events/consumer.ts`), so the widened ticket kind `incidente_seguridad` reaches notificaciones (and the apps) before mesa emits it, and mesa consumes `ventas.cotizacion.enviada/aceptada {kind "visita_extra"}` and `ventas.visita_extra.rechazada` before ventas emits them (deploy order D38: events → catalogo (no seed) → notificaciones + clientes → mesa → ventas → catalogo seed → mesa extra-visit republish → monitoreo → apps).
- **A new subject reaches a consumer only after its durable filter includes it, and a growing filter never replays.** Every new chain has a back-fill path: extra visits flagged before ventas A1 is up are re-emitted by mesa `POST /api/v1/admin/extra-visits/republish`.
- `ventas.contrato.firmado` never carries the signer's ID number (data minimization, Ley 81); the number stays in ventas' `signature_events`.

