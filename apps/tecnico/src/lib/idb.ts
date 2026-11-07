import type { QueueItem, QueueStore } from "./queue";
import type { Bootstrap } from "./types";

/**
 * IndexedDB of the technician PWA (CONTRACT §10.4): database `vijor-tecnico` v1, raw API with promise wrappers.
 * outbox: QueueItem by clientEventId (indexes bySeq, byScope) · cache: me, visits, tickets, bootstrapAt ·
 * blobs: photos waiting in the queue · meta: the persistent `seq` counter and `needsLogin`.
 * Browser only: nothing here touches `indexedDB` before the first call.
 */
export const DB_NAME = "vijor-tecnico";
export const DB_VERSION = 1;

type StoreName = "outbox" | "cache" | "blobs" | "meta";
export type CacheKey = "me" | "visits" | "tickets" | "bootstrapAt";

interface CacheRow {
  key: CacheKey;
  value: unknown;
  updatedAt: string;
}

interface MetaRow {
  key: "seq" | "needsLogin";
  value: unknown;
}

export interface BlobRow {
  id: string; // = the photo's clientEventId
  blob: Blob;
  contentType: string;
  bytes: number;
}

export interface LocalState {
  items: QueueItem[];
  needsLogin: boolean;
  cache: Partial<Record<CacheKey, unknown>>;
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function idbAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  if (!idbAvailable()) return Promise.reject(new Error("IndexedDB unavailable"));
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(err instanceof Error ? err : new Error("IndexedDB unavailable"));
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("outbox")) {
        const outbox = db.createObjectStore("outbox", { keyPath: "id" });
        outbox.createIndex("bySeq", "seq");
        outbox.createIndex("byScope", "scope");
      }
      if (!db.objectStoreNames.contains("cache")) db.createObjectStore("cache", { keyPath: "key" });
      if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs", { keyPath: "id" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
    };
    req.onsuccess = () => {
      const db = req.result;
      // A newer version opened in another tab, or the browser closed the database: reopen on the next call.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error("IndexedDB unavailable"));
  });
  dbPromise = opening;
  opening.catch(() => {
    if (dbPromise === opening) dbPromise = null;
  });
  return opening;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

/** Runs `body` in one transaction and resolves once it committed (awaiting IDB requests inside keeps it alive). */
async function withTx<T>(names: readonly StoreName[], mode: IDBTransactionMode, body: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const db = await openDb();
  const tx = db.transaction([...names], mode);
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
  });
  done.catch(() => undefined); // observed below; avoids an unhandled rejection while `body` still runs
  let result: T;
  try {
    result = await body(tx);
  } catch (err) {
    try {
      tx.abort();
    } catch {
      // already committed or aborted
    }
    await done.catch(() => undefined);
    throw err;
  }
  await done;
  return result;
}

async function allItems(tx: IDBTransaction): Promise<QueueItem[]> {
  return (await wrap<unknown[]>(tx.objectStore("outbox").index("bySeq").getAll())) as QueueItem[];
}

/** The queue's storage (§10.4): `remove` also drops the item's photo blob, `nextSeq` is a persistent counter. */
export const idbQueueStore: QueueStore = {
  all: () => withTx(["outbox"], "readonly", allItems),
  put: (item) =>
    withTx(["outbox"], "readwrite", async (tx) => {
      await wrap(tx.objectStore("outbox").put(item));
    }),
  remove: (id) =>
    withTx(["outbox", "blobs"], "readwrite", async (tx) => {
      const outbox = tx.objectStore("outbox");
      const item = (await wrap<unknown>(outbox.get(id))) as QueueItem | undefined;
      if (item?.blobId) await wrap(tx.objectStore("blobs").delete(item.blobId));
      await wrap(outbox.delete(id));
    }),
  nextSeq: () =>
    withTx(["meta"], "readwrite", async (tx) => {
      const meta = tx.objectStore("meta");
      const row = (await wrap<unknown>(meta.get("seq"))) as MetaRow | undefined;
      const next = (typeof row?.value === "number" ? row.value : 0) + 1;
      await wrap(meta.put({ key: "seq", value: next } satisfies MetaRow));
      return next;
    }),
  setNeedsLogin: (value) =>
    withTx(["meta"], "readwrite", async (tx) => {
      await wrap(tx.objectStore("meta").put({ key: "needsLogin", value } satisfies MetaRow));
    }),
};

export function blobPut(row: BlobRow): Promise<void> {
  return withTx(["blobs"], "readwrite", async (tx) => {
    await wrap(tx.objectStore("blobs").put(row));
  });
}

export function blobGet(id: string): Promise<BlobRow | undefined> {
  return withTx(["blobs"], "readonly", async (tx) => (await wrap<unknown>(tx.objectStore("blobs").get(id))) as BlobRow | undefined);
}

/** Queue, needsLogin and cache in one consistent read. */
export function readState(): Promise<LocalState> {
  return withTx(["outbox", "cache", "meta"], "readonly", async (tx) => {
    const items = await allItems(tx);
    const rows = (await wrap<unknown[]>(tx.objectStore("cache").getAll())) as CacheRow[];
    const flag = (await wrap<unknown>(tx.objectStore("meta").get("needsLogin"))) as MetaRow | undefined;
    const cache: Partial<Record<CacheKey, unknown>> = {};
    for (const row of rows) cache[row.key] = row.value;
    return { items, needsLogin: flag?.value === true, cache };
  });
}

function technicianOf(me: unknown): string | null {
  if (!me || typeof me !== "object") return null;
  const technician = (me as { technician?: unknown }).technician;
  if (!technician || typeof technician !== "object") return null;
  const id = (technician as { id?: unknown }).id;
  return typeof id === "string" ? id : null;
}

/** Deletes the photo blobs no queued item references: a queued photo always keeps its blob. */
async function pruneBlobs(tx: IDBTransaction): Promise<void> {
  const keep = new Set((await allItems(tx)).flatMap((i) => (i.blobId ? [i.blobId] : [])));
  const blobs = tx.objectStore("blobs");
  for (const id of await wrap(blobs.getAllKeys())) {
    if (typeof id === "string" && !keep.has(id)) await wrap(blobs.delete(id));
  }
}

/**
 * Stores a bootstrap and clears needsLogin. Another technician than the cached one (§10.4 rule 7) first clears the
 * cache and the blobs no queued item uses; that technician's queued items stay (shown as "de otro usuario").
 */
export function saveBootstrap(data: Bootstrap): Promise<{ switched: boolean }> {
  return withTx(["outbox", "cache", "blobs", "meta"], "readwrite", async (tx) => {
    const cache = tx.objectStore("cache");
    const previous = (await wrap<unknown>(cache.get("me"))) as CacheRow | undefined;
    const switched = previous !== undefined && technicianOf(previous.value) !== (data.me.technician?.id ?? null);
    if (switched) {
      await wrap(cache.clear());
      await pruneBlobs(tx);
    }
    const updatedAt = new Date().toISOString();
    const rows: CacheRow[] = [
      { key: "me", value: data.me, updatedAt },
      { key: "visits", value: data.visits, updatedAt },
      { key: "tickets", value: data.tickets, updatedAt },
      { key: "bootstrapAt", value: data.fetchedAt, updatedAt },
    ];
    for (const row of rows) await wrap(cache.put(row));
    await wrap(tx.objectStore("meta").put({ key: "needsLogin", value: false } satisfies MetaRow));
    return { switched };
  });
}

/** Logout (§10.4 rule 8): cache, unreferenced blobs and needsLogin; the queue is never touched here. */
export function clearSessionData(): Promise<void> {
  return withTx(["outbox", "cache", "blobs", "meta"], "readwrite", async (tx) => {
    await wrap(tx.objectStore("cache").clear());
    await pruneBlobs(tx);
    await wrap(tx.objectStore("meta").delete("needsLogin"));
  });
}
