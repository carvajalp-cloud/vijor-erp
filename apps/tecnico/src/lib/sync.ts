import { useSyncExternalStore } from "react";

import { type LocalState, blobGet, blobPut, clearSessionData, idbQueueStore, readState, saveBootstrap } from "./idb";
import type {
  CheckinBody,
  CheckoutBody,
  EquipmentCreateBody,
  EquipmentPatchBody,
  NoShowBody,
  TicketNoteBody,
  TicketResolveBody,
  TicketStatusBody,
  VisitNoteBody,
} from "./ops";
import {
  type QueueItem,
  type QueueOp,
  type SendResult,
  MAX_BACKOFF_SEC,
  SEND_TIMEOUT_MS,
  discardItem,
  enqueue,
  replay,
  retryItem,
  retryNow,
} from "./queue";
import { t } from "./t";
import {
  type Bootstrap,
  type EquipmentStatus,
  type EquipmentType,
  type GeoView,
  type MeVisit,
  PHOTO_MAX_BYTES,
  PHOTO_TYPES,
  type ResolutionCode,
  type SessionInfo,
  type TicketListItem,
} from "./types";

/**
 * Browser side of the offline model (CONTRACT §10.4): replay triggers and single flight, who is signed in, the sender
 * to the app's own route handlers, the bootstrap cache, one enqueue helper per queue op, the logout rule and a snapshot
 * for the UI (`useSync()`). Client components only; nothing touches a browser global before a function is called.
 */

const REPLAY_EVERY_MS = 30_000;
/** Connectivity check besides the `online`/`offline` events (some WebViews and emulators fire them late or never). */
const ONLINE_POLL_MS = 2_000;
/** Earliest wake-up for a backed-off item (the 30-s tick alone would delay the 2/4/8-s retries). */
const MIN_WAKE_MS = 1_000;
/** While nothing confirmed who is signed in, a replay round asks again at most this often (start, online and "Actualizar" always ask). */
const CONFIRM_RETRY_MS = 10_000;
/** `/api/session` is answered by this app alone (no mesa): it answers quickly or not at all. */
const SESSION_TIMEOUT_MS = 5_000;
const GEO_TIMEOUT_MS = 5_000;
const PHOTO_MAX_SIDE = 1600;
const PHOTO_QUALITY = 0.7;
const CHANNEL = "vijor-tecnico";

export interface SyncSnapshot {
  /** IndexedDB was read at least once. */
  ready: boolean;
  /** false when this browser cannot store anything (blocked storage): changes cannot be queued. */
  storage: boolean;
  online: boolean;
  syncing: boolean;
  needsLogin: boolean;
  /** The technician of the cached bootstrap (`GET /me`), null before the first one. */
  technicianId: string | null;
  /** Every queued item by seq: the current technician's and, on a shared device, other technicians' ones. */
  items: readonly QueueItem[];
  /** The current technician's pending and blocked items. */
  pending: number;
  /** The current technician's failed items (decided in /pendientes). */
  failed: number;
  /** The cached bootstrap: `me`, the 7-day visits, the open tickets and `fetchedAt`. */
  data: Bootstrap | null;
}

const INITIAL: SyncSnapshot = {
  ready: false,
  storage: true,
  online: true,
  syncing: false,
  needsLogin: false,
  technicianId: null,
  items: [],
  pending: 0,
  failed: 0,
  data: null,
};

let snapshot: SyncSnapshot = INITIAL;
const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;
let started = false;
let flight: Promise<number> | null = null;
let rerun = false;
let bootstrapFlight: Promise<BootstrapStatus> | null = null;
let lastBootstrap: BootstrapStatus = "ok";
let wakeTimer: number | null = null;
/**
 * Who is signed in, as confirmed in this page (§10.4 rules 1 and 7, ADR-0010 §6); null until then. Set by a bootstrap
 * (mesa resolves the session's technician) or, while mesa does not answer, by `/api/session` naming the cached
 * technician's e-mail. Dropped on every 401 and whenever the cached technician changes under it (another tab saw
 * another sign-in). A replay needs it: on a shared device the cache may still hold the previous technician while the
 * session cookie already belongs to the next person.
 */
let confirmed: { technicianId: string | null } | null = null;
let confirmFlight: Promise<BootstrapStatus> | null = null;
let confirmFailedAt = Number.NEGATIVE_INFINITY;

export type BootstrapStatus = "ok" | "offline" | "login" | "error";
export type BadgeState = "synced" | "pending" | "offline" | "login" | "error";

// ── snapshot for the UI ─────────────────────────────────────────────────────

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSnapshot(): SyncSnapshot {
  return snapshot;
}

export function getServerSnapshot(): SyncSnapshot {
  return INITIAL;
}

/** The sync snapshot in a client component (re-renders on every queue, cache or connectivity change). */
export function useSync(): SyncSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** SyncBadge precedence (§10.4): login > offline > error > pending > synced. */
export function badgeState(s: Pick<SyncSnapshot, "needsLogin" | "online" | "failed" | "pending">): BadgeState {
  if (s.needsLogin) return "login";
  if (!s.online) return "offline";
  if (s.failed > 0) return "error";
  if (s.pending > 0) return "pending";
  return "synced";
}

/** The count the badge shows: the current technician's changes not yet accepted by mesa. */
export function unsentCount(s: Pick<SyncSnapshot, "pending" | "failed">): number {
  return s.pending + s.failed;
}

export function ownItems(s: SyncSnapshot): QueueItem[] {
  return s.items.filter((i) => i.technicianId === s.technicianId);
}

/** Items queued by another technician on this device: shown as "de otro usuario", discard only (§10.4 rule 7). */
export function foreignItems(s: SyncSnapshot): QueueItem[] {
  return s.items.filter((i) => i.technicianId !== s.technicianId);
}

/** The current technician's queued ops for one scope (e.g. a pending check-in of a visit, for optimistic UI). */
export function queuedOps(s: SyncSnapshot, scope: string): QueueOp[] {
  return ownItems(s)
    .filter((i) => i.scope === scope)
    .map((i) => i.op);
}

export function findVisit(s: SyncSnapshot, id: string): MeVisit | undefined {
  return s.data?.visits.find((v) => v.id === id);
}

export function findTicket(s: SyncSnapshot, id: string): TicketListItem | undefined {
  return s.data?.tickets.find((tk) => tk.id === id);
}

export const scopes = {
  visit: (id: string): string => `visit:${id}`,
  ticket: (id: string): string => `ticket:${id}`,
  account: (id: string): string => `account:${id}`,
  equipment: (id: string): string => `equipment:${id}`,
};

function isOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine;
}

function publish(next: SyncSnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

function isBootstrap(v: unknown): v is Bootstrap {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  const me = o["me"];
  return (
    !!me &&
    typeof me === "object" &&
    Array.isArray((me as Record<string, unknown>)["roles"]) &&
    Array.isArray(o["visits"]) &&
    Array.isArray(o["tickets"]) &&
    typeof o["fetchedAt"] === "string"
  );
}

function cachedData(cache: LocalState["cache"]): Bootstrap | null {
  const candidate: unknown = { me: cache.me, visits: cache.visits, tickets: cache.tickets, fetchedAt: cache.bootstrapAt };
  return isBootstrap(candidate) ? candidate : null;
}

/** Reads IndexedDB into the snapshot; resolves with what this read found (also when another read published later). */
async function refreshSnapshot(): Promise<SyncSnapshot> {
  let next: SyncSnapshot;
  try {
    const local = await readState();
    const data = cachedData(local.cache);
    const technicianId = data?.me.technician?.id ?? null;
    const own = local.items.filter((i) => i.technicianId === technicianId);
    next = {
      ready: true,
      storage: true,
      online: isOnline(),
      syncing: flight !== null,
      needsLogin: local.needsLogin,
      technicianId,
      items: local.items,
      pending: own.filter((i) => i.state !== "failed").length,
      failed: own.filter((i) => i.state === "failed").length,
      data,
    };
  } catch (err) {
    console.error("[tecnico] local storage:", err instanceof Error ? err.message : err);
    next = { ...snapshot, ready: true, storage: false, online: isOnline(), syncing: flight !== null };
  }
  publish(next);
  return next;
}

/** A local change: refresh this tab and tell the other tabs. */
async function changed(): Promise<void> {
  await refreshSnapshot();
  channel?.postMessage("changed");
}

// ── who is signed in ────────────────────────────────────────────────────────

interface Identity {
  /** The technician confirmed in this page for the current session; null = not confirmed. */
  confirmed: { technicianId: string | null } | null;
  /** The technician of the cached bootstrap, as IndexedDB holds it now. */
  cached: { id: string; email: string | null } | null;
}

/** A fresh read of the cache; a confirmation the cache no longer agrees with (another tab's sign-in) is dropped. */
async function identity(): Promise<Identity> {
  const now = await refreshSnapshot();
  const cached = now.data?.me.technician ?? null;
  if (confirmed && confirmed.technicianId !== (cached?.id ?? null)) confirmed = null;
  return { confirmed, cached };
}

/** A 401 ended the session: the next sign-in, in this tab or another, may bring another person. */
function forgetSession(): void {
  confirmed = null;
}

function normalEmail(value: string | null | undefined): string | null {
  const v = value?.trim().toLowerCase();
  return v ? v : null;
}

function asSessionInfo(value: unknown): SessionInfo | null {
  if (!value || typeof value !== "object") return null;
  const o = value as Record<string, unknown>;
  return typeof o["authenticated"] === "boolean" && Array.isArray(o["roles"]) ? (value as SessionInfo) : null;
}

export type SessionCheck = { reachable: false } | { reachable: true; session: SessionInfo | null };

/**
 * `GET /api/session`, answered by this app alone (no mesa, never a token): `session` is null when nobody is signed in
 * (401); `reachable` is false when the app did not answer (no signal, a captive portal, the timeout).
 */
export async function checkSession(timeoutMs = SESSION_TIMEOUT_MS): Promise<SessionCheck> {
  let res: Response;
  try {
    res = await fetch("/api/session", { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    return { reachable: false };
  }
  if (res.status === 401) return { reachable: true, session: null };
  const session = res.ok && !res.redirected ? asSessionInfo(await res.json().catch(() => null)) : null;
  return session ? { reachable: true, session } : { reachable: false };
}

/**
 * mesa did not answer the bootstrap: the session's e-mail (from this app) against the cached technician's. The same
 * → that technician is the session's. Another person → the previous technician's cached data goes now (rule 7; their
 * queued items stay, listed as "de otro usuario"). No answer or no e-mail → nothing is confirmed.
 */
async function confirmBySession(): Promise<void> {
  if (!isOnline()) return;
  const check = await checkSession();
  const email = check.reachable && check.session?.authenticated ? normalEmail(check.session.email) : null;
  if (!email) return;
  const { cached } = await identity();
  const cachedEmail = normalEmail(cached?.email);
  if (!cached || !cachedEmail) return;
  if (cachedEmail === email) {
    confirmed = { technicianId: cached.id };
    return;
  }
  try {
    await clearSessionData();
  } catch (err) {
    console.error("[tecnico] local storage:", err instanceof Error ? err.message : err);
  }
  await changed();
}

/**
 * Who is signed in now (single flight): the bootstrap and, when mesa does not answer it, `/api/session`. A failed
 * confirmation is remembered so that the replay rounds do not ask on every tick.
 */
function confirmIdentity(): Promise<BootstrapStatus> {
  if (confirmFlight) return confirmFlight;
  const run = (async (): Promise<BootstrapStatus> => {
    const status = await refreshBootstrap();
    if (!confirmed && status !== "login") await confirmBySession();
    confirmFailedAt = confirmed ? Number.NEGATIVE_INFINITY : Date.now();
    return status;
  })()
    .catch((): BootstrapStatus => "error")
    .then((status) => {
      confirmFlight = null;
      return status;
    });
  confirmFlight = run;
  return run;
}

// ── replay ──────────────────────────────────────────────────────────────────

/** The queue's Sender: the app's own route handler, same origin, 15-s timeout; photos send their stored blob. */
async function sendItem(item: QueueItem): Promise<SendResult> {
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;
  if (item.blobId !== undefined) {
    const row = await blobGet(item.blobId);
    if (!row) {
      const detail = t.errors.blob_missing;
      return { status: 400, body: { status: 400, detail, errors: [{ path: "", code: "blob_missing", message: detail }] }, redirected: false, json: true };
    }
    body = row.blob;
    headers["content-type"] = row.contentType;
  } else if (item.body !== undefined) {
    body = JSON.stringify(item.body);
    headers["content-type"] = "application/json";
  }
  const res = await fetch(item.path, {
    method: item.method,
    headers,
    ...(body === undefined ? {} : { body }),
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  let json = (res.headers.get("content-type") ?? "").includes("json");
  let parsed: unknown = null;
  if (json) {
    try {
      parsed = await res.json();
    } catch {
      json = false;
    }
  }
  return { status: res.status, body: parsed, redirected: res.redirected, json };
}

async function withReplayLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && "locks" in navigator) return await navigator.locks.request("vijor-replay", fn);
  return await fn();
}

async function replayRound(): Promise<number> {
  if (!isOnline()) return 0;
  // A check in flight may be replacing a previous technician's cache (rule 7): the candidates are chosen once it settled.
  const checking = confirmFlight ?? bootstrapFlight;
  if (checking) await checking;
  let { confirmed: who } = await identity();
  if (!who && Date.now() - confirmFailedAt >= CONFIRM_RETRY_MS) {
    await confirmIdentity();
    ({ confirmed: who } = await identity());
  }
  // Rules 1 and 7: only the items of the technician confirmed for this session, never the cached one on trust.
  if (!who?.technicianId) return 0;
  const result = await replay(idbQueueStore, sendItem, () => new Date(), who.technicianId);
  if (result.needsLogin) forgetSession();
  // Rule 6: after a round that sent something, the visit and ticket states come from the server again.
  if (result.sent > 0) await refreshBootstrap();
  await changed();
  return result.sent;
}

/**
 * Runs replay rounds (§10.4 rule 4): single flight in this tab plus the `vijor-replay` Web Lock across tabs; a request
 * while a round runs schedules one more round. Resolves with the number of items mesa accepted.
 */
export function requestReplay(): Promise<number> {
  if (flight) {
    rerun = true;
    return flight;
  }
  publish({ ...snapshot, syncing: true });
  flight = (async () => {
    let sent = 0;
    try {
      do {
        rerun = false;
        sent += await withReplayLock(replayRound);
      } while (rerun);
    } catch (err) {
      console.error("[tecnico] replay:", err instanceof Error ? err.message : err);
    } finally {
      flight = null;
    }
    await refreshSnapshot();
    scheduleWake();
    return sent;
  })();
  return flight;
}

/** One timer at the earliest `nextAttemptAt` of the technician's backed-off items (rule 3 backoff: 2, 4, 8 … s). */
function scheduleWake(): void {
  if (!started || typeof window === "undefined") return;
  if (wakeTimer !== null) {
    window.clearTimeout(wakeTimer);
    wakeTimer = null;
  }
  const due = ownItems(snapshot).flatMap((i) => (i.state === "pending" && i.nextAttemptAt !== undefined ? [Date.parse(i.nextAttemptAt)] : []));
  if (due.length === 0) return;
  const wait = Math.min(Math.max(Math.min(...due) - Date.now(), MIN_WAKE_MS), MAX_BACKOFF_SEC * 1000);
  wakeTimer = window.setTimeout(() => {
    wakeTimer = null;
    if (isOnline()) void requestReplay();
  }, wait);
}

// ── bootstrap ───────────────────────────────────────────────────────────────

async function loadBootstrap(): Promise<BootstrapStatus> {
  if (!isOnline()) return "offline";
  let res: Response;
  try {
    res = await fetch("/api/sync/bootstrap", { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
  } catch {
    return "offline";
  }
  if (res.status === 401) {
    forgetSession();
    await idbQueueStore.setNeedsLogin(true).catch(() => undefined);
    await changed();
    return "login";
  }
  const body: unknown = res.ok && !res.redirected ? await res.json().catch(() => null) : null;
  if (!isBootstrap(body)) return "error";
  try {
    await saveBootstrap(body);
  } catch (err) {
    console.error("[tecnico] bootstrap cache:", err instanceof Error ? err.message : err);
    return "error";
  }
  // mesa resolved the session's technician: this page now knows who is signed in (rules 1 and 7)
  confirmed = { technicianId: body.me.technician?.id ?? null };
  await changed();
  return "ok";
}

/** `GET /api/sync/bootstrap` into the cache (single flight); a 401 sets needsLogin, a success clears it. */
export function refreshBootstrap(): Promise<BootstrapStatus> {
  if (bootstrapFlight) return bootstrapFlight;
  const run = loadBootstrap()
    .catch((): BootstrapStatus => "error")
    .then((status) => {
      lastBootstrap = status;
      bootstrapFlight = null;
      return status;
    });
  bootstrapFlight = run;
  return run;
}

/**
 * App start, `online`, the connectivity poll and "Actualizar": first who is signed in — the bootstrap (it replaces the
 * cache when another technician signed in on this device, §10.4 rule 7) or, while mesa does not answer it,
 * `/api/session` against the cached technician — so a replay never picks the previous technician's items (rule 1).
 * Then the confirmed technician's pending items are due now and one replay round runs (rule 6 refreshes the bootstrap
 * again after sends). A 401 stops here: the queue waits for a new login.
 */
export async function syncNow(): Promise<BootstrapStatus> {
  if (!isOnline()) {
    await refreshSnapshot();
    return "offline";
  }
  if (!snapshot.online) publish({ ...snapshot, online: true });
  const status = await confirmIdentity();
  if (status === "login") return status;
  const { confirmed: who } = await identity();
  if (who?.technicianId) await retryNow(idbQueueStore, who.technicianId);
  await requestReplay();
  return lastBootstrap;
}

/** Wires the triggers once per page load: start, `online`, visible again, every 30 s while items wait, other tabs. */
export function startSync(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = () => {
      void refreshSnapshot();
    };
  }
  window.addEventListener("online", () => {
    void syncNow();
  });
  window.addEventListener("offline", () => {
    void refreshSnapshot();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void requestReplay();
  });
  window.setInterval(() => {
    if (snapshot.pending > 0 && isOnline()) void requestReplay();
  }, REPLAY_EVERY_MS);
  window.setInterval(() => {
    const online = isOnline();
    if (online === snapshot.online) return;
    if (online) void syncNow();
    else void refreshSnapshot();
  }, ONLINE_POLL_MS);
  void syncNow();
}

// ── enqueue helpers (one per queue op; route handler bodies in ops.ts) ──────

/** What a helper provides: the queue adds `clientEventId` and `at`, the replay adds `sentAt`. */
type Fields<T> = Omit<T, "clientEventId" | "at" | "sentAt">;

interface Draft {
  id?: string;
  op: QueueOp;
  scope: string;
  path: string;
  method?: "POST" | "PATCH";
  body?: Record<string, unknown>;
  blobId?: string;
}

function clean(value: string | null | undefined): string | undefined {
  const v = value?.trim();
  return v ? v : undefined;
}

function invalid(): Error {
  return new Error(t.errors.invalid_body);
}

/**
 * Whose change a tap is: the technician confirmed in this page. Without a confirmation (offline, no answer, an expired
 * session) the cached technician, the last one confirmed on this device (offline-first); a session found to belong to
 * someone else has already cleared that cache, so the tap is refused.
 */
async function enqueuingTechnician(): Promise<string | null> {
  // a tap during the start-up check waits for it: it decides who is signed in
  if (confirmFlight) await confirmFlight;
  const { confirmed: who, cached } = await identity();
  return who ? who.technicianId : (cached?.id ?? null);
}

async function push(draft: Draft): Promise<QueueItem | null> {
  const technicianId = await enqueuingTechnician();
  if (!technicianId) throw new Error(t.errors.no_technician);
  const id = draft.id ?? crypto.randomUUID();
  const item = await enqueue(
    idbQueueStore,
    {
      id,
      op: draft.op,
      scope: draft.scope,
      path: draft.path,
      method: draft.method ?? "POST",
      technicianId,
      ...(draft.body ? { body: { ...draft.body, clientEventId: id, at: new Date().toISOString() } } : {}),
      ...(draft.blobId ? { blobId: draft.blobId } : {}),
    },
    () => new Date(),
  );
  await changed();
  // Rule 4: after every enqueue when online (the badge already shows the change as pending).
  if (item && isOnline()) void requestReplay();
  return item;
}

/** "Marcar llegada": null when a check-in of this visit is already queued. */
export function queueCheckin(visitId: string, geo?: GeoView): Promise<QueueItem | null> {
  const body: Fields<CheckinBody> = geo ? { geo } : {};
  return push({ op: "checkin", scope: scopes.visit(visitId), path: `/api/sync/visits/${visitId}/checkin`, body });
}

/** O12: "Voy en camino" (the customer gets a WhatsApp). */
export function queueDepart(visitId: string): Promise<QueueItem | null> {
  const body: Fields<CheckinBody> = {};
  return push({ op: "depart", scope: scopes.visit(visitId), path: `/api/sync/visits/${visitId}/depart`, body });
}

/** "Terminar visita" with "¿Qué hiciste en la visita?". */
export function queueCheckout(
  visitId: string,
  input: { summary?: string | undefined; geo?: GeoView | undefined; signature?: { name: string; idNumber?: string | undefined; image: string } | undefined; customerAbsent?: boolean | undefined; checklist?: string[] | undefined } = {},
): Promise<QueueItem | null> {
  const summary = clean(input.summary);
  const signature = input.signature ? { name: input.signature.name, ...(input.signature.idNumber ? { idNumber: input.signature.idNumber } : {}), image: input.signature.image } : undefined;
  const body: Fields<CheckoutBody> = {
    ...(summary ? { summary } : {}),
    ...(input.geo ? { geo: input.geo } : {}),
    ...(signature ? { signature } : {}),
    ...(input.customerAbsent ? { customerAbsent: true } : {}),
    ...(input.checklist ? { checklist: input.checklist } : {}),
  };
  return push({ op: "checkout", scope: scopes.visit(visitId), path: `/api/sync/visits/${visitId}/checkout`, body });
}

/** "Cliente ausente". */
export function queueNoShow(visitId: string, note?: string): Promise<QueueItem | null> {
  const text = clean(note);
  const body: Fields<NoShowBody> = text ? { note: text } : {};
  return push({ op: "no_show", scope: scopes.visit(visitId), path: `/api/sync/visits/${visitId}/no-show`, body });
}

/** "Agregar nota" on a visit. */
export function queueVisitNote(visitId: string, text: string): Promise<QueueItem | null> {
  const note = clean(text);
  if (!note) return Promise.reject(invalid());
  const body: Fields<VisitNoteBody> = { body: note };
  return push({ op: "visit_note", scope: scopes.visit(visitId), path: `/api/sync/visits/${visitId}/notes`, body });
}

/** "Tomar foto": compressed, stored as a blob, then queued (the photo goes as the raw request body). */
export async function queuePhoto(visitId: string, file: Blob): Promise<QueueItem | null> {
  const photo = await compressPhoto(file);
  const id = crypto.randomUUID();
  await blobPut({ id, blob: photo, contentType: photo.type || "image/jpeg", bytes: photo.size });
  const query = new URLSearchParams({ clientEventId: id, at: new Date().toISOString() });
  return push({ id, op: "photo", scope: scopes.visit(visitId), path: `/api/sync/visits/${visitId}/photos?${query.toString()}`, blobId: id });
}

/** "En proceso" on a ticket (the only status change the PWA makes, decision 34). */
export function queueTicketInProgress(ticketId: string, note?: string): Promise<QueueItem | null> {
  const text = clean(note);
  const body: Fields<TicketStatusBody> = { status: "en_proceso", ...(text ? { note: text } : {}) };
  return push({ op: "ticket_status", scope: scopes.ticket(ticketId), path: `/api/sync/tickets/${ticketId}/status`, body });
}

/** "Resolver": code + optional summary sent to the customer + optional internal note (N33). */
export function queueTicketResolve(
  ticketId: string,
  input: { resolutionCode: ResolutionCode; customerSummary?: string | undefined; note?: string | undefined },
): Promise<QueueItem | null> {
  const customerSummary = clean(input.customerSummary);
  const note = clean(input.note);
  const body: Fields<TicketResolveBody> = {
    resolutionCode: input.resolutionCode,
    ...(customerSummary ? { customerSummary } : {}),
    ...(note ? { note } : {}),
  };
  return push({ op: "ticket_resolve", scope: scopes.ticket(ticketId), path: `/api/sync/tickets/${ticketId}/resolve`, body });
}

/** "Agregar nota" on a ticket (an internal `nota` event in mesa). */
export function queueTicketNote(ticketId: string, text: string): Promise<QueueItem | null> {
  const note = clean(text);
  if (!note) return Promise.reject(invalid());
  const body: Fields<TicketNoteBody> = { body: note };
  return push({ op: "ticket_note", scope: scopes.ticket(ticketId), path: `/api/sync/tickets/${ticketId}/notes`, body });
}

export interface EquipmentInput {
  type: EquipmentType;
  hostname: string;
  serial?: string | undefined;
  os?: string | undefined;
  siteId?: string | undefined;
  note?: string | undefined;
  visitId?: string | undefined;
}

/** "Agregar equipo" (source manual, REQ-12). */
export function queueEquipmentCreate(accountId: string, input: EquipmentInput): Promise<QueueItem | null> {
  const hostname = clean(input.hostname);
  if (!hostname) return Promise.reject(invalid());
  const serial = clean(input.serial);
  const os = clean(input.os);
  const note = clean(input.note);
  const body: Fields<EquipmentCreateBody> = {
    type: input.type,
    hostname,
    ...(serial ? { serial } : {}),
    ...(os ? { os } : {}),
    ...(input.siteId ? { siteId: input.siteId } : {}),
    ...(note ? { note } : {}),
    ...(input.visitId ? { visitId: input.visitId } : {}),
  };
  return push({ op: "equipment_create", scope: scopes.account(accountId), path: `/api/sync/accounts/${accountId}/equipment`, body });
}

export interface EquipmentPatch {
  type?: EquipmentType | undefined;
  hostname?: string | undefined;
  serial?: string | null | undefined;
  os?: string | null | undefined;
  siteId?: string | null | undefined;
  note?: string | null | undefined;
  status?: EquipmentStatus | undefined;
}

/** "Editar" / "Retirar" (`{ status: "retirado" }`) on an equipment row mesa already knows. */
export function queueEquipmentUpdate(equipmentId: string, patch: EquipmentPatch): Promise<QueueItem | null> {
  const hostname = clean(patch.hostname);
  const body: Fields<EquipmentPatchBody> = {
    ...(patch.type ? { type: patch.type } : {}),
    ...(hostname ? { hostname } : {}),
    ...(patch.serial !== undefined ? { serial: clean(patch.serial) ?? null } : {}),
    ...(patch.os !== undefined ? { os: clean(patch.os) ?? null } : {}),
    ...(patch.siteId !== undefined ? { siteId: patch.siteId } : {}),
    ...(patch.note !== undefined ? { note: clean(patch.note) ?? null } : {}),
    ...(patch.status ? { status: patch.status } : {}),
  };
  if (Object.keys(body).length === 0) return Promise.reject(invalid());
  return push({ op: "equipment_update", scope: scopes.equipment(equipmentId), path: `/api/sync/equipment/${equipmentId}`, method: "PATCH", body });
}

/** "Reintentar" in /pendientes. */
export async function retry(id: string): Promise<void> {
  await retryItem(idbQueueStore, id);
  await changed();
  if (isOnline()) void requestReplay();
}

/** "Descartar" in /pendientes (after the confirm). */
export async function discard(id: string): Promise<void> {
  await discardItem(idbQueueStore, id);
  await changed();
}

// ── logout ──────────────────────────────────────────────────────────────────

export type LogoutCheck = { ok: true } | { ok: false; pending: number };

async function clearServiceWorkerCaches(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    registration?.active?.postMessage({ type: "clear" });
  } catch {
    // no service worker registered: nothing cached
  }
}

/**
 * "Salir" (§10.4 rule 8): refused while the current technician has queued changes (`t.account.logoutPending`);
 * otherwise clears the cache, the unused blobs and needsLogin and empties the service worker caches. The caller checks
 * first that the app answers (`checkSession`: offline the session cookie could not be deleted) and then runs the
 * Auth.js `signOut({ redirectTo: "/login" })` server action.
 */
export async function prepareLogout(): Promise<LogoutCheck> {
  await refreshSnapshot();
  const pending = ownItems(snapshot).length;
  if (pending > 0) return { ok: false, pending };
  await clearSessionData().catch(() => undefined);
  forgetSession();
  await clearServiceWorkerCaches();
  await changed();
  return { ok: true };
}

// ── device helpers ──────────────────────────────────────────────────────────

/** Position for "Marcar llegada": 5-s timeout, undefined on any error (the check-in then goes without geo). */
export function captureGeo(timeoutMs = GEO_TIMEOUT_MS): Promise<GeoView | undefined> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) return Promise.resolve(undefined);
  return new Promise<GeoView | undefined>((resolve) => {
    // getCurrentPosition's timeout does not cover an unanswered permission prompt
    const guard = window.setTimeout(() => resolve(undefined), timeoutMs + 1000);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        window.clearTimeout(guard);
        const { latitude, longitude, accuracy } = position.coords;
        resolve({ lat: latitude, lng: longitude, ...(Number.isFinite(accuracy) && accuracy >= 0 ? { accuracyM: Math.round(accuracy) } : {}) });
      },
      () => {
        window.clearTimeout(guard);
        resolve(undefined);
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60_000 },
    );
  });
}

export class PhotoError extends Error {
  constructor(public readonly code: "payload_too_large" | "unsupported_media_type") {
    super(t.errors[code]);
    this.name = "PhotoError";
  }
}

function canvasJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new PhotoError("unsupported_media_type"))), "image/jpeg", quality);
  });
}

/**
 * JPEG of at most 1600 px on the long side, quality 0.7, at most 5 MiB (§10.4 blobs). A photo the browser cannot
 * decode is sent as is when mesa accepts its type and size; otherwise PhotoError (Spanish message).
 */
export async function compressPhoto(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!bitmap) {
    if (PHOTO_TYPES.includes(file.type) && file.size <= PHOTO_MAX_BYTES) return file;
    throw new PhotoError("unsupported_media_type");
  }
  try {
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new PhotoError("unsupported_media_type");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const jpeg = await canvasJpeg(canvas, PHOTO_QUALITY);
    if (jpeg.size > PHOTO_MAX_BYTES) throw new PhotoError("payload_too_large");
    return jpeg;
  } finally {
    bitmap.close();
  }
}
