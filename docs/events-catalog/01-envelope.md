## Envelope

```ts
{
  id: string;            // uuid v7 — also the NATS Nats-Msg-Id (dedup) and the inbox key
  type: string;          // "ventas.lead.creado"
  version: 1;
  occurredAt: string;    // ISO-8601, UTC
  tenantId: "vijor";
  producer: string;      // "ventas"
  correlationId: string; // follows one business flow end to end (lead → contract → invoice; one ticket)
  causationId?: string;  // the event that caused this one
  actor?: { kind: "user" | "system" | "webhook"; id?: string };
  payload: T;            // the schema below
}
```

Money is `{ amount: string (decimal, 2 dp), currency: "USD" }`. Dates are ISO strings. IDs are UUIDs. Every payload carries the ids needed to act **without calling another module**.

