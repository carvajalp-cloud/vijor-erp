import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { QueueItem } from "./queue";
import { t } from "./t";
import type { Bootstrap, SessionInfo } from "./types";

/**
 * The sync wiring on a shared device (CONTRACT §10.4 rules 1, 3 and 7; ADR-0010 §6) with IndexedDB and fetch faked: a
 * replay only sends the items of the technician confirmed in this page — by a bootstrap, or by /api/session naming the
 * cached technician while mesa does not answer — never the cached technician's on trust, and a 401 or another tab's
 * sign-in makes the page ask again.
 */

const A = { id: "8f0c6a52-6f1e-4c55-9d11-00000000000a", name: "TEST técnico A", email: "a@vijor.test" };
const B = { id: "8f0c6a52-6f1e-4c55-9d11-00000000000b", name: "TEST técnico B", email: "b@vijor.test" };
type Technician = typeof A;
const TICKET = "0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01";
const NOTES = `/api/sync/tickets/${TICKET}/notes`;
const BOOTSTRAP = "/api/sync/bootstrap";
const SESSION = "/api/session";

/** The faked IndexedDB: the queue, the cache and needsLogin (the browser's database, copied in and out). */
const store = vi.hoisted(() => {
  const cache: Record<string, unknown> = {};
  return { items: new Map<string, QueueItem>(), cache, needsLogin: false, seq: 0, clears: 0 };
});

vi.mock("./idb", () => {
  const sorted = (): QueueItem[] => [...store.items.values()].map((i) => structuredClone(i)).sort((a, b) => a.seq - b.seq);
  return {
    idbQueueStore: {
      all: () => Promise.resolve(sorted()),
      put: (i: QueueItem) => {
        store.items.set(i.id, structuredClone(i));
        return Promise.resolve();
      },
      remove: (id: string) => {
        store.items.delete(id);
        return Promise.resolve();
      },
      nextSeq: () => {
        store.seq += 1;
        return Promise.resolve(store.seq);
      },
      setNeedsLogin: (v: boolean) => {
        store.needsLogin = v;
        return Promise.resolve();
      },
    },
    blobGet: () => Promise.resolve(undefined),
    blobPut: () => Promise.resolve(),
    readState: () => Promise.resolve({ items: sorted(), needsLogin: store.needsLogin, cache: structuredClone(store.cache) }),
    saveBootstrap: (data: Bootstrap) => {
      store.cache = { me: structuredClone(data.me), visits: [], tickets: [], bootstrapAt: data.fetchedAt };
      store.needsLogin = false;
      return Promise.resolve({ switched: true });
    },
    clearSessionData: () => {
      store.cache = {};
      store.needsLogin = false;
      store.clears += 1;
      return Promise.resolve();
    },
  };
});

type Handler = () => Response;
let routes: Record<string, Handler | undefined> = {};
let calls: string[] = [];
let online = true;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function problem(status: number, code: string): Response {
  return json(status, { status, detail: "TEST", errors: [{ path: "", code, message: "TEST" }] });
}

function bootstrapOf(technician: Technician): Bootstrap {
  return { me: { technician, roles: ["tecnico"] }, visits: [], tickets: [], fetchedAt: "2026-11-09T14:00:00.000Z" };
}

function sessionOf(email: string): SessionInfo {
  return { authenticated: true, name: "TEST", email, roles: ["tecnico"], error: null };
}

/** The same origin as the browser sees it: a route answers, anything else fails like a network error. */
function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const path = url.split("?")[0] ?? url;
  calls.push(`${init?.method ?? "GET"} ${path}`);
  const handler = routes[path];
  return handler ? Promise.resolve(handler()) : Promise.reject(new TypeError("fetch failed"));
}

/** The cached bootstrap of a technician, as a previous sync on this device left it. */
function cacheMe(technician: Technician): void {
  store.cache = { me: { technician, roles: ["tecnico"] }, visits: [], tickets: [], bootstrapAt: "2026-11-08T14:00:00.000Z" };
}

/** A ticket note queued on this device by `technicianId`. */
function queued(technicianId: string, n = 1): QueueItem {
  const id = `10000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
  const item: QueueItem = {
    id,
    seq: n,
    op: "ticket_note",
    scope: `ticket:${TICKET}`,
    path: NOTES,
    method: "POST",
    body: { clientEventId: id, at: "2026-11-08T15:00:00.000Z", body: "TEST nota" },
    technicianId,
    createdAt: "2026-11-08T15:00:00.000Z",
    attempts: 0,
    state: "pending",
  };
  store.items.set(id, structuredClone(item));
  store.seq = Math.max(store.seq, n);
  return item;
}

const sends = (): number => calls.filter((c) => c === `POST ${NOTES}`).length;
/** sync.ts keeps its state in the module: every test loads a fresh copy. */
const load = () => import("./sync");

beforeEach(() => {
  vi.resetModules();
  store.items.clear();
  store.cache = {};
  store.needsLogin = false;
  store.seq = 0;
  store.clears = 0;
  routes = {};
  calls = [];
  online = true;
  vi.stubGlobal("navigator", {
    get onLine() {
      return online;
    },
  });
  vi.stubGlobal("fetch", fakeFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("who is signed in before a replay (CONTRACT §10.4 rules 1 and 7)", () => {
  it("S1 a new sign-in: the start-up sync asks mesa first and never sends the previous technician's change", async () => {
    cacheMe(A);
    const left = queued(A.id);
    routes[BOOTSTRAP] = () => json(200, bootstrapOf(B));
    routes[NOTES] = () => json(201, { ok: true });
    const sync = await load();
    await sync.syncNow();
    expect(calls).toEqual([`GET ${BOOTSTRAP}`]);
    expect(store.items.get(left.id)).toEqual(left);
    const s = sync.getSnapshot();
    expect(s.technicianId).toBe(B.id);
    expect(sync.foreignItems(s).map((i) => i.id)).toEqual([left.id]);
  });

  it("S2 mesa does not answer and another person is signed in: nothing is sent, the previous cache goes, taps are refused", async () => {
    cacheMe(A);
    const left = queued(A.id);
    routes[BOOTSTRAP] = () => problem(502, "upstream_unavailable");
    routes[SESSION] = () => json(200, sessionOf(B.email));
    routes[NOTES] = () => json(201, { ok: true });
    const sync = await load();
    await sync.syncNow();
    expect(calls).toEqual([`GET ${BOOTSTRAP}`, `GET ${SESSION}`]);
    expect(store.clears).toBe(1);
    expect(sync.getSnapshot().technicianId).toBeNull();
    expect(sync.foreignItems(sync.getSnapshot()).map((i) => i.id)).toEqual([left.id]);
    await expect(sync.queueTicketNote(TICKET, "TEST nota de B")).rejects.toThrow(t.errors.no_technician);
    await sync.requestReplay();
    expect(sends()).toBe(0);
    expect([...store.items.keys()]).toEqual([left.id]);
  });

  it("S3 mesa does not answer the bootstrap but the session is the cached technician's: the queue goes out", async () => {
    cacheMe(A);
    const mine = queued(A.id);
    routes[BOOTSTRAP] = () => problem(502, "upstream_unavailable");
    routes[SESSION] = () => json(200, sessionOf(" A@Vijor.TEST "));
    routes[NOTES] = () => json(201, { ok: true });
    const sync = await load();
    await sync.syncNow();
    expect(sends()).toBe(1);
    expect(store.items.has(mine.id)).toBe(false);
    expect(store.clears).toBe(0);
  });

  it("S4 without any answer nothing is sent; offline a tap is still queued as the cached technician", async () => {
    cacheMe(A);
    queued(A.id);
    const sync = await load(); // no route: every request fails like a network error
    await sync.syncNow();
    expect(calls).toEqual([`GET ${BOOTSTRAP}`, `GET ${SESSION}`]);
    online = false;
    const item = await sync.queueTicketNote(TICKET, "TEST nota sin señal");
    expect(item?.technicianId).toBe(A.id);
    expect(store.items.size).toBe(2);
    expect(sends()).toBe(0);
  });

  it("S5 a 401 forgets who was signed in: after the next sign-in the earlier change is not sent again", async () => {
    cacheMe(A);
    routes[BOOTSTRAP] = () => json(200, bootstrapOf(A));
    routes[NOTES] = () => {
      // A's session ended; B signs in (another tab) before the next round
      routes[BOOTSTRAP] = () => json(200, bootstrapOf(B));
      return problem(401, "session_expired");
    };
    const sync = await load();
    await sync.syncNow();
    const item = await sync.queueTicketNote(TICKET, "TEST nota de A");
    expect(item?.technicianId).toBe(A.id);
    await sync.requestReplay();
    expect(sends()).toBe(1);
    expect(store.items.get(item!.id)).toMatchObject({ state: "pending", attempts: 0, technicianId: A.id });
    expect(sync.getSnapshot().technicianId).toBe(B.id);
  });

  it("S6 the cached technician changed under a confirmed session (another tab): the round asks again first", async () => {
    cacheMe(A);
    const left = queued(A.id);
    routes[BOOTSTRAP] = () => json(200, bootstrapOf(A));
    routes[NOTES] = () => problem(503, "storage_unavailable");
    const sync = await load();
    await sync.syncNow();
    expect(sends()).toBe(1);
    expect(store.items.get(left.id)).toMatchObject({ state: "pending", attempts: 1 });
    // another tab: B signed in and its bootstrap replaced the cache; A's change is due again
    cacheMe(B);
    routes[BOOTSTRAP] = () => json(200, bootstrapOf(B));
    routes[NOTES] = () => json(201, { ok: true });
    store.items.set(left.id, { ...store.items.get(left.id)!, nextAttemptAt: "2026-01-01T00:00:00.000Z" });
    await sync.requestReplay();
    expect(sends()).toBe(1);
    expect(store.items.get(left.id)).toMatchObject({ technicianId: A.id, attempts: 1 });
    expect(sync.getSnapshot().technicianId).toBe(B.id);
  });

  it("S7 a tap during the start-up check waits for it and is queued as the signed-in technician", async () => {
    cacheMe(A);
    routes[BOOTSTRAP] = () => json(200, bootstrapOf(B));
    routes[NOTES] = () => json(201, { ok: true });
    const sync = await load();
    const starting = sync.syncNow();
    const item = await sync.queueTicketNote(TICKET, "TEST nota de B");
    await starting;
    await sync.requestReplay();
    expect(item?.technicianId).toBe(B.id);
    expect(sends()).toBe(1);
    expect(store.items.size).toBe(0);
  });
});
