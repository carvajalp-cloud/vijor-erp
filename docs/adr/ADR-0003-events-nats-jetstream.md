# ADR-0003 — Inter-module communication: events on NATS JetStream, nothing else

Status: proposed · Date: 2026-11-06

## Context
The brief fixes "communication between modules only by events" and NATS JetStream, with the property that a module that is down receives its events when it returns, and that a module can be rebuilt without affecting the others.

## Decision
- **One JetStream stream per publishing module**: `VIJOR_CATALOGO` captures `catalogo.>`, `VIJOR_VENTAS` captures `ventas.>`, … (10 streams). Retention: limits-based, **30 days / 2 GB per stream** (configurable), so a rebuilt module can replay a month from the stream head. Storage: file.
- **Subjects**: `<module>.<entity>.<event>.v<N>` — lowercase, Spanish business vocabulary (`ventas.contrato.firmado.v1`). The version is part of the subject: a breaking change publishes `.v2` and keeps `.v1` for one release; consumers subscribe to the versions they understand.
- **Durable pull consumers, one per (consuming module, stream)** — e.g. `mesa` has `mesa-on-ventas`, `mesa-on-monitoreo`, … Ack-explicit, max-deliver 10 with backoff, then the message goes to the module's **dead-letter subject** `dlq.<module>` and raises an alert.
- **Delivery is at-least-once**; every consumer is **idempotent** through the `inbox` table (ADR-0004). JetStream de-duplication on `Nats-Msg-Id` = event `id` (2-minute window) is the first line, the inbox the second.
- **Envelope and payload contracts live in `packages/events`** as Zod schemas; producers validate before publishing, consumers validate before handling. A payload carries every id the consumer needs — a consumer never calls another module to "complete" an event.
- **No synchronous calls between services.** Not REST, not NATS request/reply. Cross-module reads become read models fed by events; cross-module workflows are choreographed sagas (ADR-0004). Infrastructure services (Keycloak Admin, MinIO, Gotenberg) may be called directly.

## Consequences
- A module can be stopped, upgraded or rebuilt from scratch: its consumers resume from their last ack, or replay from the beginning when the database is recreated.
- Eventual consistency is the norm; UIs show "pending" states explicitly (e.g. a visit request until `mesa.visita.confirmada` arrives).
- Streams and consumers are declared as code in `infra/nats/` and created by `service-kit` at start-up (idempotent `AddStream`/`AddConsumer`), so a new environment needs no manual NATS setup.
