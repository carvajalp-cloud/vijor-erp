/**
 * Offline write queue of the technician PWA (CONTRACT §10.4): pure ordering and outcome rules, storage-agnostic.
 * `idb.ts` provides the IndexedDB store, `sync.ts` the browser sender and the triggers; `queue.test.ts` drives these
 * rules with an in-memory store (Q1–Q10).
 */

export type QueueOp =
  | "checkin"
  | "depart"
  | "checkout"
  | "no_show"
  | "visit_note"
  | "photo"
  | "ticket_status"
  | "ticket_resolve"
  | "ticket_note"
  | "equipment_create"
  | "equipment_update";

export type QueueState = "pending" | "blocked" | "failed";

export interface QueueError {
  status: number;
  detail: string;
  code?: string | undefined;
}

export interface QueueItem {
  id: string; // clientEventId = crypto.randomUUID()
  seq: number; // persistent monotonic order (never the device clock)
  op: QueueOp; // server ledger op for ticket_note is "ticket_event"
  scope: string; // "visit:<id>" | "ticket:<id>" | "account:<id>" | "equipment:<id>"
  path: string; // e.g. "/api/sync/visits/<id>/checkin"
  method: "POST" | "PATCH";
  body?: Record<string, unknown> | undefined; // includes clientEventId and `at` (device ISO at tap time)
  blobId?: string | undefined;
  technicianId: string; // the enqueuing technician; items of another technician are never replayed
  createdAt: string;
  attempts: number;
  nextAttemptAt?: string | undefined;
  state: QueueState;
  lastError?: QueueError | undefined;
}

export interface QueueStore {
  all(): Promise<QueueItem[]>;
  put(i: QueueItem): Promise<void>;
  remove(id: string): Promise<void>;
  nextSeq(): Promise<number>;
  setNeedsLogin(v: boolean): Promise<void>;
}

export interface SendResult {
  status: number;
  body: unknown;
  redirected: boolean;
  json: boolean;
}

/** Sends one item to the app's own route handler; rejects on a network error or the 15-s timeout. */
export type Sender = (i: QueueItem) => Promise<SendResult>;

export interface ReplayResult {
  sent: number;
  needsLogin: boolean;
  remaining: number;
}

export const SEND_TIMEOUT_MS = 15_000;
export const MAX_BACKOFF_SEC = 300;
/** One queued check-in / check-out / no-show per visit (its button is disabled after the tap). */
export const DEDUPED_OPS: ReadonlySet<QueueOp> = new Set<QueueOp>(["checkin", "depart", "checkout", "no_show"]);
/** 409 codes meaning "an earlier change is not there yet": the item waits and is retried next round. */
const BLOCKING_CODES: ReadonlySet<string> = new Set(["checkin_required", "dependency_pending"]);
/** 4xx statuses that describe a passing condition: retried with backoff like a 5xx. */
const TRANSIENT_4XX: ReadonlySet<number> = new Set([408, 425, 429]);

/** Seconds until the next attempt after `attempts` failed ones: 2, 4, 8 … capped at 5 minutes. */
export function backoffSeconds(attempts: number): number {
  return Math.min(MAX_BACKOFF_SEC, 2 ** attempts);
}

type Outcome =
  | { kind: "sent"; clearsLogin: boolean }
  | { kind: "login" }
  | { kind: "blocked"; error: QueueError }
  | { kind: "failed"; error: QueueError }
  | { kind: "retry"; error: QueueError };

/** `errors[0].code` of a problem body (CONTRACT C4). */
export function problemCode(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const errors = (body as { errors?: unknown }).errors;
  if (!Array.isArray(errors)) return undefined;
  const first: unknown = errors[0];
  if (!first || typeof first !== "object") return undefined;
  const code = (first as { code?: unknown }).code;
  return typeof code === "string" && code ? code : undefined;
}

function problemDetail(body: unknown, status: number): string {
  if (body && typeof body === "object") {
    const detail = (body as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail) return detail;
  }
  return `HTTP ${status}`;
}

/** Rule 3 of §10.4, applied to one answer. */
export function outcomeOf(r: SendResult): Outcome {
  // A redirect or an HTML page (login page, captive portal) proves nothing: retried later.
  if (r.redirected || !r.json) return { kind: "retry", error: { status: r.status, detail: `HTTP ${r.status}`, code: "unexpected_response" } };
  if (r.status >= 200 && r.status < 300) return { kind: "sent", clearsLogin: true };
  if (r.status === 401) return { kind: "login" };
  const code = problemCode(r.body);
  const error: QueueError = { status: r.status, detail: problemDetail(r.body, r.status), ...(code ? { code } : {}) };
  if (r.status === 409 && code === "already_done") return { kind: "sent", clearsLogin: false };
  if (r.status === 409 && code !== undefined && BLOCKING_CODES.has(code)) return { kind: "blocked", error };
  if (r.status >= 400 && r.status < 500 && !TRANSIENT_4XX.has(r.status)) return { kind: "failed", error };
  return { kind: "retry", error: code ? error : { ...error, code: r.status >= 500 ? "server_error" : "unexpected_response" } };
}

function networkOutcome(err: unknown): Outcome {
  const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
  return { kind: "retry", error: { status: 0, detail: err instanceof Error ? err.message : "network error", code: timedOut ? "timeout" : "network" } };
}

function bySeq(a: QueueItem, b: QueueItem): number {
  return a.seq - b.seq || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

/** Rule 1: pending items wait for `nextAttemptAt`; blocked items are retried every round; failed ones wait for the technician. */
function runnable(item: QueueItem, at: Date): boolean {
  if (item.state === "failed") return false;
  if (item.state === "pending" && item.nextAttemptAt !== undefined) return Date.parse(item.nextAttemptAt) <= at.getTime();
  return true;
}

/** Rule 2: every attempt carries the device time it was sent at (mesa corrects the device clock with it, N4). */
function withSentAt(item: QueueItem, at: Date): QueueItem {
  return item.body ? { ...item, body: { ...item.body, sentAt: at.toISOString() } } : item;
}

function settle(item: QueueItem, outcome: Extract<Outcome, { error: QueueError }>, at: Date): QueueItem {
  const { nextAttemptAt: _previous, ...base } = item;
  const attempts = item.attempts + 1;
  if (outcome.kind === "retry") {
    return { ...base, attempts, state: "pending", nextAttemptAt: new Date(at.getTime() + backoffSeconds(attempts) * 1000).toISOString(), lastError: outcome.error };
  }
  return { ...base, attempts, state: outcome.kind, lastError: outcome.error };
}

async function countOwn(store: QueueStore, technicianId: string): Promise<number> {
  return (await store.all()).filter((i) => i.technicianId === technicianId).length;
}

/**
 * One replay round (§10.4 rules 1–3). Only the current technician's items, in `seq` order; per scope strictly
 * sequential (the first item that does not go through stops its scope for this round), scopes independent.
 * 2xx → removed (+ blob, by the store) and needsLogin cleared; 409 `already_done` → removed; 409
 * `checkin_required`/`dependency_pending` → blocked; other 4xx → failed; 401 → the whole round stops, needsLogin is
 * set and nothing is touched; 5xx / 408 / 425 / 429, network errors, timeouts, redirects and non-JSON answers → pending
 * with `attempts + 1` and `nextAttemptAt = now + min(300 s, 2^attempts s)`.
 */
export async function replay(store: QueueStore, send: Sender, now: () => Date, technicianId: string): Promise<ReplayResult> {
  const candidates = (await store.all()).filter((i) => i.technicianId === technicianId).sort(bySeq);
  const stopped = new Set<string>();
  let sent = 0;
  for (const item of candidates) {
    if (stopped.has(item.scope)) continue;
    const at = now();
    if (!runnable(item, at)) {
      stopped.add(item.scope);
      continue;
    }
    let outcome: Outcome;
    try {
      outcome = outcomeOf(await send(withSentAt(item, at)));
    } catch (err) {
      outcome = networkOutcome(err);
    }
    if (outcome.kind === "login") {
      await store.setNeedsLogin(true);
      return { sent, needsLogin: true, remaining: await countOwn(store, technicianId) };
    }
    if (outcome.kind === "sent") {
      await store.remove(item.id);
      if (outcome.clearsLogin) await store.setNeedsLogin(false);
      sent += 1;
      continue;
    }
    stopped.add(item.scope);
    await store.put(settle(item, outcome, now()));
  }
  return { sent, needsLogin: false, remaining: await countOwn(store, technicianId) };
}

/**
 * Queues one change (rule 5). Returns null when the same id is already queued, or when a check-in / check-out /
 * no-show of the same technician is already queued for the visit (in any state: the technician retries or discards
 * that one in /pendientes). Notes, photos and equipment are never deduped.
 */
export async function enqueue(store: QueueStore, item: Omit<QueueItem, "seq" | "attempts" | "state" | "createdAt">, now: () => Date): Promise<QueueItem | null> {
  const queued = await store.all();
  if (queued.some((i) => i.id === item.id)) return null;
  if (DEDUPED_OPS.has(item.op) && queued.some((i) => i.technicianId === item.technicianId && i.scope === item.scope && i.op === item.op)) return null;
  const { nextAttemptAt: _next, lastError: _error, ...fields } = item;
  const fresh: QueueItem = { ...fields, seq: await store.nextSeq(), attempts: 0, state: "pending", createdAt: now().toISOString() };
  await store.put(fresh);
  return fresh;
}

/** "Reintentar" in /pendientes: back to pending, due now (the item keeps its place in the order). */
export async function retryItem(store: QueueStore, id: string): Promise<void> {
  const item = (await store.all()).find((i) => i.id === id);
  if (!item) return;
  const { nextAttemptAt: _next, lastError: _error, ...base } = item;
  await store.put({ ...base, state: "pending" });
}

/** "Descartar" in /pendientes (the store drops the photo blob with it). */
export async function discardItem(store: QueueStore, id: string): Promise<void> {
  await store.remove(id);
}

/** Connectivity is back (or the technician asked): the technician's pending items are due now; blocked/failed untouched. */
export async function retryNow(store: QueueStore, technicianId: string): Promise<number> {
  let changed = 0;
  for (const item of await store.all()) {
    if (item.technicianId !== technicianId || item.state !== "pending" || item.nextAttemptAt === undefined) continue;
    const { nextAttemptAt: _next, ...base } = item;
    await store.put(base);
    changed += 1;
  }
  return changed;
}
