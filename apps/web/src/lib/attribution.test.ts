import { runInNewContext } from "node:vm";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AttributionCapture } from "../components/attribution-capture";

import {
  STORAGE_KEY,
  type State,
  attributionCore,
  attributionFor,
  capture,
  captureScript,
  currentAttribution,
  externalReferrer,
  nextState,
  parseState,
  readState,
  storageMode,
  touchFromLocation,
  writeState,
} from "./attribution";

const HOST = "vijornetworks.com";
const SITE = `https://${HOST}`;
const DAY = 24 * 60 * 60 * 1000;
const t0 = new Date("2026-11-07T15:00:00.000Z");
const later = (days: number) => new Date(t0.getTime() + days * DAY);

class MemoryStorage {
  readonly data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

function browser(opts: { href: string; referrer?: string; local?: unknown; session?: unknown }) {
  const url = new URL(opts.href);
  const win: Record<string, unknown> = { location: { href: url.href, host: url.host, pathname: url.pathname, search: url.search } };
  Object.defineProperty(win, "localStorage", {
    get: () => {
      if (opts.local instanceof Error) throw opts.local;
      return opts.local;
    },
  });
  Object.defineProperty(win, "sessionStorage", {
    get: () => {
      if (opts.session instanceof Error) throw opts.session;
      return opts.session;
    },
  });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", { referrer: opts.referrer ?? "" });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("T-WEB (CONTRACT §8.5)", () => {
  it("1. a first visit with utm sets first and last", () => {
    const touch = touchFromLocation(`${SITE}/?utm_source=google&utm_medium=cpc&utm_campaign=e2e6`, "", t0, HOST);
    expect(touch).toEqual({ source: "google", medium: "cpc", campaign: "e2e6", landingPath: "/", at: t0.toISOString() });
    const s = nextState(null, touch, t0);
    expect(s).toEqual({ v: 1, first: touch, last: touch });
  });

  it("2. a later direct visit keeps both", () => {
    const first = touchFromLocation(`${SITE}/?utm_source=google&utm_medium=cpc`, "", t0, HOST);
    const s = nextState(null, first, t0);
    const direct = touchFromLocation(`${SITE}/contacto`, "", later(3), HOST);
    expect(direct).toBeNull();
    expect(nextState(s, direct, later(3))).toBe(s);
  });

  it("3. a later facebook referrer replaces last only", () => {
    const first = touchFromLocation(`${SITE}/?utm_source=google&utm_medium=cpc`, "", t0, HOST);
    const s = nextState(null, first, t0);
    const fb = touchFromLocation(`${SITE}/soporte-ti`, "https://www.facebook.com/", later(5), HOST);
    expect(fb).toEqual({ referrer: "https://www.facebook.com/", landingPath: "/soporte-ti", at: later(5).toISOString() });
    const n = nextState(s, fb, later(5));
    expect(n?.first).toEqual(first);
    expect(n?.last).toEqual(fb);
  });

  it("4. an own-site referrer is ignored (with or without www)", () => {
    expect(touchFromLocation(`${SITE}/contacto`, `${SITE}/soporte-ti?x=1`, t0, HOST)).toBeNull();
    expect(touchFromLocation(`${SITE}/contacto`, `https://www.${HOST}/`, t0, HOST)).toBeNull();
    expect(touchFromLocation("http://localhost:3100/contacto", "http://localhost:3100/", t0, "localhost:3100")).toBeNull();
  });

  it("5. an expired first (more than 90 days) is replaced", () => {
    const old = touchFromLocation(`${SITE}/?utm_source=google`, "", t0, HOST);
    const s = nextState(null, old, t0);
    const fresh = touchFromLocation(`${SITE}/?utm_source=boletin&utm_medium=correo`, "", later(91), HOST);
    expect(nextState(s, fresh, later(91))).toEqual({ v: 1, first: fresh, last: fresh });
    // 90 days exactly is still alive; a direct visit after expiry forgets the state
    expect(nextState(s, null, later(90))).toBe(s);
    expect(nextState(s, null, later(91))).toBeNull();
  });

  it("6. a gclid is stored as its kind only, never its value", () => {
    const touch = touchFromLocation(`${SITE}/internet?gclid=Cj0KCQSECRET123`, "", t0, HOST);
    expect(touch).toEqual({ clickIdKind: "gclid", landingPath: "/internet", at: t0.toISOString() });
    expect(JSON.stringify(touch)).not.toContain("SECRET");
    expect(touchFromLocation(`${SITE}/?fbclid=abc`, "", t0, HOST)?.clickIdKind).toBe("fbclid");
    expect(touchFromLocation(`${SITE}/?msclkid=abc`, "", t0, HOST)?.clickIdKind).toBe("msclkid");
    expect(touchFromLocation(`${SITE}/?gclid=`, "", t0, HOST)).toBeNull();
  });

  it("7. the query and fragment of a referrer are stripped", () => {
    const touch = touchFromLocation(`${SITE}/`, "https://www.google.com/search?q=soporte+ti+panama#top", t0, HOST);
    expect(touch?.referrer).toBe("https://www.google.com/search");
    expect(externalReferrer("android-app://com.google.android.gm/", HOST)).toBeUndefined();
    expect(externalReferrer("no es una url", HOST)).toBeUndefined();
    expect(externalReferrer("", HOST)).toBeUndefined();
  });

  it("8. without stored state the form sends the current URL's fields", () => {
    const here = touchFromLocation(`${SITE}/contacto?utm_source=whatsapp&utm_medium=mensaje`, "", t0, HOST);
    expect(attributionFor(null, here)).toEqual({ source: "whatsapp", medium: "mensaje", landingPath: "/contacto", at: t0.toISOString() });
    expect(attributionFor(null, null)).toBeUndefined();
  });
});

describe("attributionFor with state", () => {
  it("sends the last touch flat and the first touch as firstTouch", () => {
    const first = touchFromLocation(`${SITE}/?utm_source=google&utm_medium=cpc&gclid=x`, "", t0, HOST);
    const last = touchFromLocation(`${SITE}/soporte-ti`, "https://l.facebook.com/l.php?u=x", later(2), HOST);
    const s = nextState(nextState(null, first, t0), last, later(2));
    expect(attributionFor(s, null)).toEqual({
      referrer: "https://l.facebook.com/l.php",
      landingPath: "/soporte-ti",
      at: later(2).toISOString(),
      clickIdKind: undefined,
      firstTouch: first,
    });
  });
});

describe("touchFromLocation limits", () => {
  it("cuts utm values to 200 and referrer/landingPath to 500 characters, trims blanks", () => {
    const long = "a".repeat(300);
    const touch = touchFromLocation(`${SITE}/${"p".repeat(600)}?utm_source=${long}&utm_term=%20%20&utm_content=%20x%20`, `https://otro.com/${"r".repeat(600)}`, t0, HOST);
    expect(touch?.source).toHaveLength(200);
    expect(touch?.term).toBeUndefined();
    expect(touch?.content).toBe("x");
    expect(touch?.landingPath).toHaveLength(500);
    expect(touch?.referrer).toHaveLength(500);
  });
  it("an invalid href is no touch", () => {
    expect(touchFromLocation("::", "", t0, HOST)).toBeNull();
  });
  it("a reload of the same touch keeps the stored state", () => {
    const touch = touchFromLocation(`${SITE}/?utm_source=google`, "", t0, HOST);
    const s = nextState(null, touch, t0);
    const again = touchFromLocation(`${SITE}/?utm_source=google`, "", later(1), HOST);
    expect(nextState(s, again, later(1))).toBe(s);
  });
});

describe("parseState", () => {
  it("accepts only a well-formed v1 state", () => {
    const s: State = { v: 1, first: { landingPath: "/", at: t0.toISOString() }, last: { landingPath: "/", source: "x", at: t0.toISOString() } };
    expect(parseState(JSON.stringify(s))).toEqual(s);
    expect(parseState(null)).toBeNull();
    expect(parseState("{")).toBeNull();
    expect(parseState("null")).toBeNull();
    expect(parseState(JSON.stringify({ ...s, v: 2 }))).toBeNull();
    expect(parseState(JSON.stringify({ ...s, first: { at: "x" } }))).toBeNull();
    expect(parseState(JSON.stringify({ ...s, last: { ...s.last, source: 5 } }))).toBeNull();
    expect(parseState(JSON.stringify({ ...s, last: { ...s.last, clickIdKind: "otro" } }))).toBeNull();
  });
});

describe("storage wrappers", () => {
  it("default mode is local; NEXT_PUBLIC_ATTRIBUTION_STORAGE=session switches to sessionStorage", () => {
    expect(storageMode(undefined)).toBe("local");
    expect(storageMode("local")).toBe("local");
    expect(storageMode("session")).toBe("session");

    const local = new MemoryStorage();
    const session = new MemoryStorage();
    browser({ href: `${SITE}/?utm_source=google`, local, session });
    vi.stubEnv("NEXT_PUBLIC_ATTRIBUTION_STORAGE", "session");
    capture("", t0);
    expect(session.data.has(STORAGE_KEY)).toBe(true);
    expect(local.data.size).toBe(0);
    expect(readState(t0)?.first.source).toBe("google");
  });

  it("capture writes to localStorage by default and the form gets first + last", () => {
    const local = new MemoryStorage();
    browser({ href: `${SITE}/?utm_source=google&utm_medium=cpc&utm_campaign=e2e6`, local });
    capture("", t0);
    expect(JSON.parse(local.getItem(STORAGE_KEY) ?? "{}")).toMatchObject({ v: 1, first: { source: "google", landingPath: "/" } });
    browser({ href: `${SITE}/contacto`, local });
    capture(`${SITE}/`, later(1));
    const a = currentAttribution(later(1));
    expect(a?.source).toBe("google");
    expect(a?.firstTouch?.source).toBe("google");
    expect(a?.firstTouch?.landingPath).toBe("/");
  });

  it("readState drops an expired state; writeState(null) removes it", () => {
    const local = new MemoryStorage();
    browser({ href: `${SITE}/`, local });
    const s: State = { v: 1, first: { landingPath: "/", source: "g", at: t0.toISOString() }, last: { landingPath: "/", source: "g", at: t0.toISOString() } };
    expect(writeState(s, "local")).toBe(true);
    expect(readState(later(10), "local")).toEqual(s);
    expect(readState(later(91), "local")).toBeNull();
    expect(writeState(null, "local")).toBe(true);
    expect(local.data.size).toBe(0);
  });

  it("storage that throws (private mode) → no state, fallback to the current URL, never an error", () => {
    browser({ href: `${SITE}/contacto?utm_source=whatsapp`, local: new Error("SecurityError"), session: new Error("SecurityError") });
    expect(readState(t0)).toBeNull();
    expect(writeState({ v: 1, first: { landingPath: "/", at: t0.toISOString() }, last: { landingPath: "/", at: t0.toISOString() } })).toBe(false);
    expect(() => capture("", t0)).not.toThrow();
    expect(currentAttribution(t0)).toEqual({ source: "whatsapp", landingPath: "/contacto", at: t0.toISOString() });
  });

  it("setItem/getItem that throw (quota, blocked) never escape", () => {
    const bad = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("quota"); }, removeItem: () => { throw new Error("blocked"); } };
    browser({ href: `${SITE}/?utm_source=google`, local: bad });
    expect(readState(t0)).toBeNull();
    expect(writeState(null)).toBe(false);
    expect(() => capture("", t0)).not.toThrow();
    expect(currentAttribution(t0)?.source).toBe("google");
  });

  it("a direct visit without state still sends the landing path (Phase-1 shape)", () => {
    browser({ href: `${SITE}/contacto`, local: new MemoryStorage() });
    expect(currentAttribution(t0)).toEqual({ landingPath: "/contacto", at: t0.toISOString() });
  });

  it("on the server (no window) nothing is read or written", () => {
    expect(readState(t0)).toBeNull();
    expect(writeState(null)).toBe(false);
    expect(currentAttribution(t0)).toBeUndefined();
    expect(() => capture("", t0)).not.toThrow();
  });
});

describe("<AttributionCapture />", () => {
  it("renders no visible content: one inline script element and nothing else (no layout chunk to hydrate)", () => {
    const html = renderToStaticMarkup(createElement(AttributionCapture));
    expect(html).toMatch(/^<script id="vijor-atr">[^<]*(<[^/][^<]*)*<\/script>$/);
    const inner = html.slice('<script id="vijor-atr">'.length, -"</script>".length);
    expect(inner).not.toContain("</");
    expect(inner).toBe(captureScript());
  });
});

/**
 * Runs the inline script the way a browser does: in a fresh V8 context whose only globals are the browser ones
 * (window, location, document, URL, timers), so any reference to this module's scope would fail.
 */
function runScript(code: string, opts: { href: string; referrer?: string; local?: unknown; session?: unknown; idle?: boolean }) {
  browser(opts);
  const url = new URL(opts.href);
  const pending: (() => void)[] = [];
  const queue = (cb: () => void) => {
    pending.push(cb);
  };
  const sandbox: Record<string, unknown> = {
    window: (globalThis as unknown as { window: unknown }).window,
    location: { href: url.href, host: url.host, pathname: url.pathname },
    document: { referrer: opts.referrer ?? "" },
    URL,
  };
  if (opts.idle === false) sandbox["setTimeout"] = queue;
  else sandbox["requestIdleCallback"] = queue;
  runInNewContext(code, sandbox);
  return pending;
}

describe("captureScript (inline capture of the root layout)", () => {
  it("is self-contained: the serialized core works with only globals in scope", () => {
    const c = runInNewContext(`(${attributionCore.toString()})()`, { URL }) as ReturnType<typeof attributionCore>;
    expect(JSON.parse(JSON.stringify(c.touchFromLocation(`${SITE}/?utm_source=google`, "", t0, HOST)))).toEqual({ source: "google", landingPath: "/", at: t0.toISOString() });
  });

  it("captures the URL at load, stores first/last only when idle, and the form then sends firstTouch", () => {
    const local = new MemoryStorage();
    const pending = runScript(captureScript("local"), { href: `${SITE}/?utm_source=google&utm_medium=cpc&utm_campaign=e2e6&gclid=SECRET`, referrer: "https://www.google.com/search?q=x", local });
    expect(local.data.size).toBe(0); // nothing done before the browser is idle
    expect(pending).toHaveLength(1);
    pending[0]?.();
    const s = parseState(local.getItem(STORAGE_KEY));
    expect(s?.first).toMatchObject({ source: "google", medium: "cpc", campaign: "e2e6", landingPath: "/", clickIdKind: "gclid", referrer: "https://www.google.com/search" });
    expect(s?.last).toEqual(s?.first);
    expect(local.getItem(STORAGE_KEY)).not.toContain("SECRET");

    browser({ href: `${SITE}/contacto`, local });
    const a = currentAttribution();
    expect(a?.source).toBe("google");
    expect(a?.firstTouch?.landingPath).toBe("/");
  });

  it("a direct visit stores nothing; a later facebook visit replaces last only (same rules as capture())", () => {
    const local = new MemoryStorage();
    runScript(captureScript("local"), { href: `${SITE}/internet`, local })[0]?.();
    expect(local.data.size).toBe(0);
    runScript(captureScript("local"), { href: `${SITE}/?utm_source=google`, local })[0]?.();
    runScript(captureScript("local"), { href: `${SITE}/soporte-ti`, referrer: "https://www.facebook.com/", local })[0]?.();
    const s = parseState(local.getItem(STORAGE_KEY));
    expect(s?.first.source).toBe("google");
    expect(s?.last).toMatchObject({ referrer: "https://www.facebook.com/", landingPath: "/soporte-ti" });
    // an own-site referrer is never a touch
    runScript(captureScript("local"), { href: `${SITE}/contacto`, referrer: `${SITE}/`, local })[0]?.();
    expect(parseState(local.getItem(STORAGE_KEY))?.last.landingPath).toBe("/soporte-ti");
  });

  it("session mode writes to sessionStorage; without requestIdleCallback it falls back to setTimeout", () => {
    const local = new MemoryStorage();
    const session = new MemoryStorage();
    const pending = runScript(captureScript("session"), { href: `${SITE}/?utm_source=boletin`, local, session, idle: false });
    expect(pending).toHaveLength(1);
    pending[0]?.();
    expect(session.data.has(STORAGE_KEY)).toBe(true);
    expect(local.data.size).toBe(0);
    expect(captureScript()).toContain('"local"');
    vi.stubEnv("NEXT_PUBLIC_ATTRIBUTION_STORAGE", "session");
    expect(captureScript()).toContain('"session"');
  });

  it("storage that throws (private mode) never escapes the script", () => {
    const bad = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("quota"); }, removeItem: () => { throw new Error("blocked"); } };
    const p1 = runScript(captureScript("local"), { href: `${SITE}/?utm_source=google`, local: new Error("SecurityError") });
    expect(() => p1[0]?.()).not.toThrow();
    const p2 = runScript(captureScript("local"), { href: `${SITE}/?utm_source=google`, local: bad });
    expect(() => p2[0]?.()).not.toThrow();
  });

  it("the serialized core never tests `typeof window` (Next folds it to \"undefined\" in the server bundle it is read from)", () => {
    expect(attributionCore.toString()).not.toMatch(/typeof\s+window/);
    expect(captureScript("local")).toContain("localStorage");
  });

  it("an escaped </script> can never appear in the emitted code", () => {
    expect(captureScript("local")).not.toMatch(/<\/script/i);
  });
});
