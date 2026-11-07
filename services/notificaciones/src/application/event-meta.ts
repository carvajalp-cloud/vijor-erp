/** What a handler keeps from the envelope of the event it handles (C3; service-local, not exported by @vijor/events). */
export interface EventMeta {
  correlationId: string;
  causationId: string;
  occurredAt: string;
}

/** `causationId` is the id of the event being handled. */
export function metaOf(envelope: { id: string; correlationId: string; occurredAt: string }): EventMeta {
  return { correlationId: envelope.correlationId, causationId: envelope.id, occurredAt: envelope.occurredAt };
}
