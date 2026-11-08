/**
 * Phase 6 (CONTRACT D28, §8.5): first-party first/last-touch attribution.
 *
 * The browser keeps `{ v: 1, first, last }` under `vijor_atr_v1` in localStorage (or sessionStorage when
 * NEXT_PUBLIC_ATTRIBUTION_STORAGE=session, lawyer fallback L3). No cookie, no third party.
 * - A touch exists when the URL has `utm_*` or a click id, or the referrer is another site.
 * - `first` is set once (or again after 90 days); `last` is replaced by every later non-direct touch.
 * - Referrer kept as origin + path (no query, no fragment); click ids kept as their kind only, never the value.
 *
 * The whole runtime lives in ONE self-contained function, `attributionCore`: it references nothing outside its
 * own body (only globals such as URL, JSON, Date, window), so the root layout can ship it as a tiny inline script
 * (`captureScript()`, rendered by `<AttributionCapture />`) instead of a hydrated client component — no layout
 * chunk, no hydration cost (Lighthouse round 3). The forms import the same functions through this module.
 * Pure parts take everything as arguments (tested in attribution.test.ts); storage access never throws.
 */

export const STORAGE_KEY = "vijor_atr_v1";
export const TTL_MS = 90 * 24 * 60 * 60 * 1000;

export type ClickIdKind = "gclid" | "fbclid" | "msclkid";

/** One visit's origin. `at` is the ISO instant of the visit. */
export interface Touch {
  source?: string | undefined;
  medium?: string | undefined;
  campaign?: string | undefined;
  content?: string | undefined;
  term?: string | undefined;
  referrer?: string | undefined;
  landingPath: string;
  clickIdKind?: ClickIdKind | undefined;
  at: string;
}

export interface State {
  v: 1;
  first: Touch;
  last: Touch;
}

/** What the forms send (ventas `attribution`): flat = last non-direct touch, `firstTouch` = first visit. */
export interface Attribution {
  source?: string | undefined;
  medium?: string | undefined;
  campaign?: string | undefined;
  content?: string | undefined;
  term?: string | undefined;
  referrer?: string | undefined;
  landingPath?: string | undefined;
  clickIdKind?: ClickIdKind | undefined;
  at?: string | undefined;
  firstTouch?: Touch | undefined;
}

export type StorageMode = "local" | "session";

/**
 * Self-contained on purpose: no reference to anything declared outside this function (it is serialized with
 * `Function.prototype.toString` into the inline capture script). Keep constants and helpers inside it.
 */
export function attributionCore() {
  const KEY = "vijor_atr_v1";
  const TTL = 90 * 24 * 60 * 60 * 1000;
  const UTM_MAX = 200; // ventas: z.string().max(200)
  const URL_MAX = 500; // ventas: referrer / landingPath max(500)
  const CLICK_IDS: ClickIdKind[] = ["gclid", "fbclid", "msclkid"];
  const UTM_FIELDS = ["source", "medium", "campaign", "content", "term"] as const;

  function cut(value: string | null, max: number): string | undefined {
    const v = value ? value.trim() : "";
    return v ? v.slice(0, max) : undefined;
  }

  function bareHost(host: string): string {
    return host.toLowerCase().replace(/^www\./, "");
  }

  /** origin + pathname of an external http(s) referrer; undefined for an own-site, empty or invalid one. */
  function externalReferrer(referrer: string, siteHost: string): string | undefined {
    if (!referrer) return undefined;
    let url: URL;
    try {
      url = new URL(referrer);
    } catch {
      return undefined;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    if (bareHost(url.host) === bareHost(siteHost)) return undefined;
    return (url.origin + url.pathname).slice(0, URL_MAX);
  }

  /** The touch of the current page view, or null when the visit is direct (no utm, no click id, no external referrer). */
  function touchFromLocation(href: string, referrer: string, now: Date, siteHost: string): Touch | null {
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      return null;
    }
    const q = url.searchParams;
    const touch: Touch = { landingPath: (url.pathname || "/").slice(0, URL_MAX), at: now.toISOString() };
    let found = false;
    for (const f of UTM_FIELDS) {
      const v = cut(q.get("utm_" + f), UTM_MAX);
      if (v) {
        touch[f] = v;
        found = true;
      }
    }
    for (const k of CLICK_IDS) {
      const id = q.get(k);
      if (id && id.trim()) {
        touch.clickIdKind = k;
        found = true;
        break;
      }
    }
    const ref = externalReferrer(referrer, siteHost);
    if (ref) {
      touch.referrer = ref;
      found = true;
    }
    return found ? touch : null;
  }

  function expired(touch: Touch, now: Date): boolean {
    const at = Date.parse(touch.at);
    return !Number.isFinite(at) || now.getTime() - at > TTL;
  }

  function sameOrigin(a: Touch, b: Touch): boolean {
    return (
      a.source === b.source &&
      a.medium === b.medium &&
      a.campaign === b.campaign &&
      a.content === b.content &&
      a.term === b.term &&
      a.referrer === b.referrer &&
      a.clickIdKind === b.clickIdKind &&
      a.landingPath === b.landingPath
    );
  }

  /**
   * Next stored state. `first` lives 90 days and is set when absent or expired; `last` is replaced only by a
   * non-null touch (a direct visit never overwrites it). A reload of the same touch keeps the stored one.
   */
  function nextState(prev: State | null, touch: Touch | null, now: Date): State | null {
    const live = prev && !expired(prev.first, now) ? prev : null;
    if (!touch) return live;
    if (!live) return { v: 1, first: touch, last: touch };
    if (sameOrigin(live.last, touch)) return live;
    return { v: 1, first: live.first, last: touch };
  }

  function isTouch(x: unknown): x is Touch {
    if (!x || typeof x !== "object") return false;
    const t = x as Record<string, unknown>;
    if (typeof t["landingPath"] !== "string" || typeof t["at"] !== "string") return false;
    const keys: string[] = ["source", "medium", "campaign", "content", "term", "referrer"];
    for (const k of keys) if (t[k] !== undefined && typeof t[k] !== "string") return false;
    const kind = t["clickIdKind"];
    return kind === undefined || CLICK_IDS.indexOf(kind as ClickIdKind) >= 0;
  }

  /** Parses a stored value; anything malformed (or another version) is treated as no state. */
  function parseState(raw: string | null): State | null {
    if (!raw) return null;
    try {
      const s = JSON.parse(raw) as unknown;
      if (!s || typeof s !== "object") return null;
      const o = s as Record<string, unknown>;
      const first = o["first"];
      const last = o["last"];
      if (o["v"] !== 1 || !isTouch(first) || !isTouch(last)) return null;
      return { v: 1, first, last };
    } catch {
      return null;
    }
  }

  function storage(mode: StorageMode): Storage | null {
    try {
      // `globalThis["window"]`, never `typeof window`: Next folds `typeof window` to "undefined" in the server
      // bundle, and this function is serialized from the server bundle into the inline script.
      const w = (globalThis as unknown as Record<string, { localStorage?: Storage; sessionStorage?: Storage } | undefined>)["window"];
      if (!w) return null;
      return (mode === "session" ? w.sessionStorage : w.localStorage) || null;
    } catch {
      return null; // Safari private mode, blocked site data…
    }
  }

  /** The stored state, or null (no storage, nothing stored, malformed or expired). Never throws. */
  function readState(now: Date, mode: StorageMode): State | null {
    try {
      const st = storage(mode);
      const s = parseState(st ? st.getItem(KEY) : null);
      return s && !expired(s.first, now) ? s : null;
    } catch {
      return null;
    }
  }

  /** Stores the state (null removes it). Returns false when storage is unavailable; never throws. */
  function writeState(state: State | null, mode: StorageMode): boolean {
    try {
      const st = storage(mode);
      if (!st) return false;
      if (state) st.setItem(KEY, JSON.stringify(state));
      else st.removeItem(KEY);
      return true;
    } catch {
      return false;
    }
  }

  /** Records one page view given its href, referrer and host. Never throws. */
  function record(href: string, referrer: string, host: string, now: Date, mode: StorageMode): void {
    try {
      const touch = touchFromLocation(href, referrer, now, host);
      const prev = readState(now, mode);
      const next = nextState(prev, touch, now);
      if (next !== prev) writeState(next, mode);
    } catch {
      // attribution must never break the page
    }
  }

  return { externalReferrer, touchFromLocation, nextState, parseState, readState, writeState, record };
}

const core = attributionCore();

export const externalReferrer = core.externalReferrer;
export const touchFromLocation = core.touchFromLocation;
export const nextState = core.nextState;
export const parseState = core.parseState;

/** The form's `attribution`: stored state when there is one, else today's fields of the current URL. */
export function attributionFor(state: State | null, fallback: Touch | null): Attribution | undefined {
  if (state) return { ...state.last, at: state.last.at, clickIdKind: state.last.clickIdKind, firstTouch: state.first };
  if (fallback) return { ...fallback };
  return undefined;
}

// ---------------------------------------------------------------- browser storage (never throws)

/** NEXT_PUBLIC_ATTRIBUTION_STORAGE is inlined at build time: switching it needs a forced web build. */
export function storageMode(value: string | undefined = process.env.NEXT_PUBLIC_ATTRIBUTION_STORAGE): StorageMode {
  return value === "session" ? "session" : "local";
}

/** The stored state, or null (no storage, nothing stored, malformed or expired). Never throws. */
export function readState(now: Date = new Date(), mode: StorageMode = storageMode()): State | null {
  return core.readState(now, mode);
}

/** Stores the state (null removes it). Returns false when storage is unavailable; never throws. */
export function writeState(state: State | null, mode: StorageMode = storageMode()): boolean {
  return core.writeState(state, mode);
}

/** Records the current page view. `referrer` is "" for anything but the first view of the document. Never throws. */
export function capture(referrer: string, now: Date = new Date()): void {
  try {
    if (typeof window === "undefined") return;
    core.record(window.location.href, referrer, window.location.host, now, storageMode());
  } catch {
    // attribution must never break the page
  }
}

/** What a form sends: stored first/last touch, else the current URL's fields (always at least `landingPath`). Never throws. */
export function currentAttribution(now: Date = new Date()): Attribution | undefined {
  try {
    if (typeof window === "undefined") return undefined;
    const here = touchFromLocation(window.location.href, document.referrer, now, window.location.host);
    return attributionFor(readState(now), here ?? { landingPath: window.location.pathname.slice(0, 500), at: now.toISOString() });
  } catch {
    return undefined;
  }
}

/**
 * The inline script of the root layout. It reads the URL, referrer and host at once (before any client-side
 * navigation can change them) and does the storage work when the browser is idle, so it never adds to the
 * main-thread work Lighthouse counts. It runs once per document load: client-side navigations carry no utm
 * and no external referrer (document.referrer is only meaningful for the first view), so they are never a touch.
 * `</` is escaped so the code can never close its own `<script>` element.
 */
export function captureScript(mode: StorageMode = storageMode()): string {
  const body =
    "(function(){try{" +
    "var c=(" + attributionCore.toString() + ")();" +
    "var h=location.href,r=document.referrer,o=location.host;" +
    "var go=function(){c.record(h,r,o,new Date()," + JSON.stringify(mode) + ")};" +
    "if(typeof requestIdleCallback==='function')requestIdleCallback(go,{timeout:3000});else setTimeout(go,200)" +
    "}catch(e){}})();";
  return body.replace(/<\//g, "<\\/");
}
