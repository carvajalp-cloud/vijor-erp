# @vijor/events

The only shared business vocabulary between modules: every event's subject, version and payload as a Zod schema (ADR-0003, `docs/events-catalog.md`).

```ts
import { PlanActualizado, streamNameFor } from "@vijor/events";
PlanActualizado.subject   // "catalogo.plan.actualizado.v1"
PlanActualizado.schema    // full envelope (id, type, version, occurredAt, tenantId, producer, correlationId, actor?, payload)
PlanActualizado.payload   // payload schema only
streamNameFor("catalogo") // "VIJOR_CATALOGO"
```

Rules: subject `<module>.<entity>.<event>.v<N>`; a breaking payload change is a new `v<N+1>` kept alongside the old one for one release; money is a decimal string with 2 dp (`moneySchema`), never a float; dates are ISO-8601 with offset.

Files: one per producing module (`catalogo.ts`, `ventas.ts`, `mesa.ts`, `notificaciones.ts`, …); `index.ts` exposes `ALL_EVENTS` and `EVENTS_BY_SUBJECT` for tooling and tests.
