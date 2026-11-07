import { describe, expect, it, vi } from "vitest";

import { type QueueItem, type QueueStore, type SendResult, type Sender, backoffSeconds, enqueue, replay, retryItem, retryNow } from "./queue";

const NOW = new Date("2026-11-09T14:00:00.000Z"); // Monday 09:00 in Panamá
const now = (): Date => NOW;
const TECH = "8f0c6a52-6f1e-4c55-9d11-000000000001";
const OTHER = "8f0c6a52-6f1e-4c55-9d11-000000000002";
const plus = (seconds: number): string => new Date(NOW.getTime() + seconds * 1000).toISOString();
const uuid = (n: number): string => `20000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;

/** In-memory QueueStore: copies rows in and out like IndexedDB and lists them in insertion order, so the tests prove
 * that the replay itself orders by seq. */
function memoryStore(initial: QueueItem[] = [], needsLogin = false) {
  const rows = new Map<string, QueueItem>();
  for (const i of initial) rows.set(i.id, structuredClone(i));
  const state = { needsLogin, seq: initial.reduce((max, i) => Math.max(max, i.seq), 0) };
  const store: QueueStore = {
    all: () => Promise.resolve([...rows.values()].map((i) => structuredClone(i))),
    put: (i) => {
      rows.set(i.id, structuredClone(i));
      return Promise.resolve();
    },
    remove: (id) => {
      rows.delete(id);
      return Promise.resolve();
    },
    nextSeq: () => {
      state.seq += 1;
      return Promise.resolve(state.seq);
    },
    setNeedsLogin: (v) => {
      state.needsLogin = v;
      return Promise.resolve();
    },
  };
  return { store, rows, state };
}

let counter = 0;
function item(overrides: Partial<QueueItem> = {}): QueueItem {
  counter += 1;
  const id = overrides.id ?? `10000000-0000-4000-8000-${counter.toString().padStart(12, "0")}`;
  return {
    id,
    seq: counter,
    op: "visit_note",
    scope: "visit:a",
    path: "/api/sync/visits/a/notes",
    method: "POST",
    body: { clientEventId: id, at: "2026-11-09T13:55:00.000Z", body: "TEST nota" },
    technicianId: TECH,
    createdAt: "2026-11-09T13:55:00.000Z",
    attempts: 0,
    state: "pending",
    ...overrides,
  };
}

const ok = (status = 200): SendResult => ({ status, body: { visitId: "a" }, redirected: false, json: true });
const problem = (status: number, code?: string): SendResult => ({
  status,
  body: { status, detail: "detalle del servidor", errors: code ? [{ path: "", code, message: "mensaje" }] : [] },
  redirected: false,
  json: true,
});

function timeoutError(): Error {
  const err = new Error("The operation was aborted due to timeout");
  err.name = "TimeoutError";
  return err;
}

/** A Sender answering per item id (200 by default) that records what it was given. */
function sender(answers: Record<string, SendResult | Error> = {}) {
  return vi.fn<Sender>((i) => {
    const answer = answers[i.id];
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve(answer ?? ok());
  });
}

const sentIds = (send: ReturnType<typeof sender>): string[] => send.mock.calls.map(([i]) => i.id);

describe("replay (CONTRACT §10.4)", () => {
  it("Q1 two 2xx empty the queue, in seq order, each attempt stamped with sentAt", async () => {
    const second = item({ seq: 8, scope: "ticket:t1", op: "ticket_note", path: "/api/sync/tickets/t1/notes" });
    const first = item({ seq: 3, op: "checkin", path: "/api/sync/visits/a/checkin" });
    const m = memoryStore([second, first]);
    const send = sender({ [second.id]: ok(201) });
    const result = await replay(m.store, send, now, TECH);
    expect(sentIds(send)).toEqual([first.id, second.id]);
    expect(send.mock.calls[0]![0].body).toEqual({ ...first.body, sentAt: NOW.toISOString() });
    expect(result).toEqual({ sent: 2, needsLogin: false, remaining: 0 });
    expect(m.rows.size).toBe(0);
  });

  it("Q2 a network error removes nothing: attempts 1 and nextAttemptAt in 2 s (a timeout likewise)", async () => {
    const a = item();
    const b = item({ scope: "ticket:t1" });
    const m = memoryStore([a, b]);
    const result = await replay(m.store, sender({ [a.id]: new TypeError("fetch failed"), [b.id]: timeoutError() }), now, TECH);
    expect(result).toEqual({ sent: 0, needsLogin: false, remaining: 2 });
    expect(m.rows.get(a.id)).toEqual({ ...a, attempts: 1, nextAttemptAt: plus(2), lastError: { status: 0, detail: "fetch failed", code: "network" } });
    expect(m.rows.get(b.id)).toMatchObject({ state: "pending", attempts: 1, nextAttemptAt: plus(2), lastError: { status: 0, code: "timeout" } });
  });

  it("Q3 a 401 stops the whole replay, sets needsLogin and leaves the queue intact", async () => {
    const a = item();
    const b = item({ scope: "ticket:t1", op: "ticket_note", path: "/api/sync/tickets/t1/notes" });
    const m = memoryStore([a, b]);
    const send = sender({ [a.id]: problem(401, "session_expired") });
    const result = await replay(m.store, send, now, TECH);
    expect(result).toEqual({ sent: 0, needsLogin: true, remaining: 2 });
    expect(m.state.needsLogin).toBe(true);
    expect(sentIds(send)).toEqual([a.id]);
    expect(m.rows.get(a.id)).toEqual(a);
    expect(m.rows.get(b.id)).toEqual(b);
  });

  it("Q4 409 checkin_required blocks its scope while another scope proceeds; blocked items are retried next round", async () => {
    const checkout = item({ op: "checkout", path: "/api/sync/visits/a/checkout" });
    const behind = item();
    const otherVisit = item({ scope: "visit:b", path: "/api/sync/visits/b/notes" });
    const ticketNote = item({ scope: "ticket:t1", op: "ticket_note", path: "/api/sync/tickets/t1/notes" });
    const m = memoryStore([checkout, behind, otherVisit, ticketNote]);
    const send = sender({ [checkout.id]: problem(409, "checkin_required"), [otherVisit.id]: problem(409, "dependency_pending") });
    const first = await replay(m.store, send, now, TECH);
    expect(sentIds(send)).toEqual([checkout.id, otherVisit.id, ticketNote.id]);
    expect(first).toEqual({ sent: 1, needsLogin: false, remaining: 3 });
    expect(m.rows.get(checkout.id)).toEqual({ ...checkout, state: "blocked", attempts: 1, lastError: { status: 409, detail: "detalle del servidor", code: "checkin_required" } });
    expect(m.rows.get(otherVisit.id)).toMatchObject({ state: "blocked", attempts: 1, lastError: { code: "dependency_pending" } });
    expect(m.rows.get(behind.id)).toEqual(behind);
    // next round: the check-in reached mesa meanwhile, so the blocked items and the one behind go out in order
    const again = sender();
    const second = await replay(m.store, again, now, TECH);
    expect(sentIds(again)).toEqual([checkout.id, behind.id, otherVisit.id]);
    expect(second).toEqual({ sent: 3, needsLogin: false, remaining: 0 });
  });

  it("Q5 409 already_done is dropped as success", async () => {
    const checkin = item({ op: "checkin", path: "/api/sync/visits/a/checkin" });
    const m = memoryStore([checkin]);
    const result = await replay(m.store, sender({ [checkin.id]: problem(409, "already_done") }), now, TECH);
    expect(result).toEqual({ sent: 1, needsLogin: false, remaining: 0 });
    expect(m.rows.has(checkin.id)).toBe(false);
  });

  it("Q6 a 422 fails the item with lastError.code, holds its scope and is only retried by the technician", async () => {
    const bad = item();
    const behind = item();
    const m = memoryStore([bad, behind]);
    await replay(m.store, sender({ [bad.id]: problem(422, "invalid_type") }), now, TECH);
    expect(m.rows.get(bad.id)).toEqual({ ...bad, state: "failed", attempts: 1, lastError: { status: 422, detail: "detalle del servidor", code: "invalid_type" } });
    expect(m.rows.get(behind.id)).toEqual(behind);
    const idle = sender();
    expect(await replay(m.store, idle, now, TECH)).toEqual({ sent: 0, needsLogin: false, remaining: 2 });
    expect(idle).not.toHaveBeenCalled();
    await retryItem(m.store, bad.id); // "Reintentar" in /pendientes
    expect(m.rows.get(bad.id)).toEqual({ ...bad, state: "pending", attempts: 1 });
    const resend = sender();
    await replay(m.store, resend, now, TECH);
    expect(sentIds(resend)).toEqual([bad.id, behind.id]);
    expect(m.rows.size).toBe(0);
  });

  const failing: { status: number; code: string | undefined }[] = [
    { status: 400, code: "invalid_type" },
    { status: 403, code: "not_your_visit" },
    { status: 404, code: undefined },
    { status: 409, code: "idempotency_key_reused" },
    { status: 409, code: "visit_closed" },
    { status: 413, code: "payload_too_large" },
    { status: 415, code: "unsupported_media_type" },
  ];
  it.each(failing)("Q6 a $status ($code) fails the item and holds its scope", async ({ status, code }) => {
    const a = item();
    const b = item();
    const m = memoryStore([a, b]);
    const send = sender({ [a.id]: problem(status, code) });
    await replay(m.store, send, now, TECH);
    expect(sentIds(send)).toEqual([a.id]);
    expect(m.rows.get(a.id)).toMatchObject({ state: "failed", attempts: 1, lastError: { status, detail: "detalle del servidor" } });
    expect(m.rows.get(a.id)?.lastError?.code).toBe(code);
    expect(m.rows.get(b.id)).toEqual(b);
  });

  it("Q7 a 503, a redirected answer, a non-JSON answer and a 429 stay pending with a backoff", async () => {
    const a = item({ scope: "visit:a" });
    const b = item({ scope: "visit:b" });
    const c = item({ scope: "visit:c" });
    const d = item({ scope: "visit:d" });
    const m = memoryStore([a, b, c, d]);
    const send = sender({
      [a.id]: problem(503, "storage_unavailable"),
      [b.id]: { status: 200, body: null, redirected: true, json: false },
      [c.id]: { status: 200, body: null, redirected: false, json: false },
      [d.id]: problem(429),
    });
    expect(await replay(m.store, send, now, TECH)).toEqual({ sent: 0, needsLogin: false, remaining: 4 });
    for (const i of [a, b, c, d]) expect(m.rows.get(i.id)).toMatchObject({ state: "pending", attempts: 1, nextAttemptAt: plus(2) });
    expect(m.rows.get(a.id)?.lastError).toEqual({ status: 503, detail: "detalle del servidor", code: "storage_unavailable" });
    expect(m.rows.get(b.id)?.lastError?.code).toBe("unexpected_response");
    expect(m.rows.get(c.id)?.lastError?.code).toBe("unexpected_response");
  });

  it("Q7 the backoff doubles up to 5 minutes and an item waiting for it holds its scope until retryNow", async () => {
    expect([1, 2, 3, 8, 9, 30].map((n) => backoffSeconds(n))).toEqual([2, 4, 8, 256, 300, 300]);
    const waiting = item({ scope: "visit:a", attempts: 2, nextAttemptAt: plus(10) });
    const behind = item({ scope: "visit:a" });
    const due = item({ scope: "visit:b", attempts: 3, nextAttemptAt: plus(-1) });
    const m = memoryStore([waiting, behind, due]);
    const send = sender({ [due.id]: problem(502) });
    await replay(m.store, send, now, TECH);
    expect(sentIds(send)).toEqual([due.id]);
    expect(m.rows.get(due.id)).toMatchObject({ state: "pending", attempts: 4, nextAttemptAt: plus(16), lastError: { status: 502, code: "server_error" } });
    expect(m.rows.get(waiting.id)).toEqual(waiting);
    expect(m.rows.get(behind.id)).toEqual(behind);
    // the device is online again: everything pending is due now, attempts kept
    expect(await retryNow(m.store, TECH)).toBe(2);
    expect(m.rows.get(waiting.id)).toEqual({ ...waiting, nextAttemptAt: undefined });
    const resend = sender();
    await replay(m.store, resend, now, TECH);
    expect(sentIds(resend)).toEqual([waiting.id, behind.id, due.id]);
  });

  it("Q9 items of another technician are never replayed and never hold a scope", async () => {
    const foreign = item({ technicianId: OTHER, op: "checkin", path: "/api/sync/visits/a/checkin" });
    const own = item();
    const m = memoryStore([foreign, own]);
    const send = sender();
    expect(await replay(m.store, send, now, TECH)).toEqual({ sent: 1, needsLogin: false, remaining: 0 });
    expect(sentIds(send)).toEqual([own.id]);
    expect(m.rows.get(foreign.id)).toEqual(foreign);
    expect(await retryNow(m.store, TECH)).toBe(0);
  });

  it("Q10 a 2xx clears needsLogin", async () => {
    const a = item();
    const m = memoryStore([a], true);
    expect(await replay(m.store, sender(), now, TECH)).toEqual({ sent: 1, needsLogin: false, remaining: 0 });
    expect(m.state.needsLogin).toBe(false);
  });
});

describe("enqueue (CONTRACT §10.4 rule 5)", () => {
  const draft = (id: string, op: "checkin" | "checkout" | "no_show" | "visit_note" = "checkin") => ({
    id,
    op,
    scope: "visit:a",
    path: `/api/sync/visits/a/${op}`,
    method: "POST" as const,
    technicianId: TECH,
    body: { clientEventId: id, at: NOW.toISOString() },
  });

  it("Q8 a second check-in of the same visit is not queued while the first is; notes are never deduped", async () => {
    const m = memoryStore();
    const first = await enqueue(m.store, draft(uuid(1)), now);
    expect(first).toEqual({ ...draft(uuid(1)), seq: 1, attempts: 0, state: "pending", createdAt: NOW.toISOString() });
    expect(await enqueue(m.store, draft(uuid(2)), now)).toBeNull();
    // still deduped after the first one failed: the technician retries or discards it in /pendientes
    await m.store.put({ ...first!, state: "failed" });
    expect(await enqueue(m.store, draft(uuid(3)), now)).toBeNull();
    // another visit or another technician is another check-in
    expect(await enqueue(m.store, { ...draft(uuid(4)), scope: "visit:b", path: "/api/sync/visits/b/checkin" }, now)).toMatchObject({ seq: 2 });
    expect(await enqueue(m.store, { ...draft(uuid(5)), technicianId: OTHER }, now)).toMatchObject({ seq: 3 });
    expect(await enqueue(m.store, draft(uuid(6), "visit_note"), now)).toMatchObject({ seq: 4 });
    expect(await enqueue(m.store, draft(uuid(7), "visit_note"), now)).toMatchObject({ seq: 5 });
    // the same clientEventId twice is one item
    expect(await enqueue(m.store, draft(uuid(7), "visit_note"), now)).toBeNull();
    expect(m.rows.size).toBe(5);
  });

  it.each(["checkout", "no_show"] as const)("Q8 %s is deduped per visit too", async (op) => {
    const m = memoryStore();
    expect(await enqueue(m.store, draft(uuid(10), op), now)).not.toBeNull();
    expect(await enqueue(m.store, draft(uuid(11), op), now)).toBeNull();
    expect(m.rows.size).toBe(1);
  });
});
