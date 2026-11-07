import { type Server, createServer as createHttpServer } from "node:http";
import { type AddressInfo, type Socket, createServer as createTcpServer } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { classifyHttpError, isBlockedPort, mapLimit, probeTarget } from "./prober.js";

const portOf = (s: { address(): string | AddressInfo | null }) => (s.address() as AddressInfo).port;
const listen = <T extends { listen(port: number, host: string, cb: () => void): unknown }>(s: T) =>
  new Promise<T>((resolve) => {
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
const close = (s: { close(cb: () => void): unknown }) =>
  new Promise<void>((resolve) => {
    s.close(() => resolve());
  });

let http: Server;
let silent: ReturnType<typeof createTcpServer>;
const silentSockets: Socket[] = [];
let closedPort: number;

beforeAll(async () => {
  http = await listen(
    createHttpServer((req, res) => {
      if (req.url === "/down") {
        res.writeHead(503).end("mantenimiento");
        return;
      }
      if (req.url === "/moved") {
        res.writeHead(302, { location: "http://127.0.0.1:9/" }).end();
        return;
      }
      res.writeHead(200, { "content-type": "text/plain" }).end("ok");
    }),
  );
  // Accepts connections and never answers: an HTTP probe must time out.
  silent = await listen(createTcpServer((socket) => silentSockets.push(socket)));
  const gone = await listen(createTcpServer());
  closedPort = portOf(gone);
  await close(gone);
});

afterAll(async () => {
  for (const s of silentSockets) s.destroy();
  http.closeAllConnections();
  await close(http);
  await close(silent);
});

describe("probeTarget http", () => {
  it("any HTTP answer is reachable, redirects are not followed", async () => {
    const base = `http://127.0.0.1:${portOf(http)}`;
    for (const path of ["/", "/down", "/moved"]) {
      const o = await probeTarget(`${base}${path}`, "http", 2000);
      expect(o.kind).toBe("ok");
      if (o.kind === "ok") expect(o.latencyMs).toBeGreaterThanOrEqual(0);
    }
  });

  it("a refused connection fails (Spanish reason, socket code in parentheses)", async () => {
    expect(await probeTarget(`http://127.0.0.1:${closedPort}/`, "http", 2000)).toEqual({
      kind: "fail",
      error: "conexión rechazada (ECONNREFUSED)",
    });
  });

  it("a silent server times out", async () => {
    expect(await probeTarget(`http://127.0.0.1:${portOf(silent)}/`, "http", 500)).toEqual({
      kind: "fail",
      error: "sin respuesta en 500 ms",
    });
  });

  it("an invalid target fails without network I/O", async () => {
    expect(await probeTarget("ftp://x", "http", 500)).toEqual({
      kind: "fail",
      error: "destino no válido: se espera una URL http(s)://",
    });
    expect(await probeTarget("router", "tcp", 500)).toEqual({
      kind: "fail",
      error: "destino no válido: se espera host:puerto",
    });
  });
});

/** A TCP server answering a minimal HTTP response, on the first free port that fetch refuses (WHATWG bad ports). */
async function listenOnBlockedPort(): Promise<{ server: ReturnType<typeof createTcpServer>; port: number }> {
  for (const port of [10080, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 5061, 3659]) {
    const server = createTcpServer((socket) => {
      // the probe drops the connection right after the handshake: its RST must not crash the test run
      socket.on("error", () => undefined);
      socket.end("HTTP/1.1 204 No Content\r\nconnection: close\r\n\r\n");
    });
    const bound = await new Promise<boolean>((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => resolve(true));
    });
    if (bound) return { server, port };
  }
  throw new Error("no free blocked port to listen on");
}

describe("probeTarget http on a port fetch refuses (WHATWG bad ports)", () => {
  it("undici rejects port 9 locally with exactly the error isBlockedPort expects", async () => {
    const err = await fetch("http://127.0.0.1:9/").then(
      () => null,
      (e: unknown) => e,
    );
    expect(isBlockedPort(err)).toBe(true);
    expect(isBlockedPort(new TypeError("fetch failed", { cause: new Error("other side closed") }))).toBe(
      false,
    );
    expect(isBlockedPort(new Error("bad port"))).toBe(false);
    expect(isBlockedPort("bad port")).toBe(false);
  });

  it("falls back to a TCP handshake: a listening port is up, a closed one fails with the socket reason", async () => {
    const blocked = await listenOnBlockedPort();
    try {
      expect((await probeTarget(`http://127.0.0.1:${blocked.port}/`, "http", 2000)).kind).toBe("ok");
    } finally {
      await close(blocked.server);
    }
    // nothing listens on port 9 (discard) on the dev server; without the fallback this was the codeless "bad port"
    expect(await probeTarget("http://127.0.0.1:9/", "http", 2000)).toEqual({
      kind: "fail",
      error: "conexión rechazada (ECONNREFUSED)",
    });
  });
});

describe("probeTarget tcp", () => {
  it("a completed handshake is ok, a refused one fails", async () => {
    const ok = await probeTarget(`127.0.0.1:${portOf(silent)}`, "tcp", 2000);
    expect(ok.kind).toBe("ok");
    expect(await probeTarget(`127.0.0.1:${closedPort}`, "tcp", 2000)).toEqual({
      kind: "fail",
      error: "conexión rechazada (ECONNREFUSED)",
    });
  });
});

describe("classifyHttpError", () => {
  const fetchFailed = (code: string) =>
    new TypeError("fetch failed", { cause: Object.assign(new Error(`${code} detail`), { code }) });

  it("certificate errors prove the link answers", () => {
    for (const code of [
      "DEPTH_ZERO_SELF_SIGNED_CERT",
      "SELF_SIGNED_CERT_IN_CHAIN",
      "CERT_HAS_EXPIRED",
      "ERR_TLS_CERT_ALTNAME_INVALID",
      "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    ]) {
      expect(classifyHttpError(fetchFailed(code), 5000, 42)).toEqual({ kind: "ok", latencyMs: 42 });
    }
  });

  it("timeouts, socket errors and odd values fail with a Spanish reason", () => {
    expect(
      classifyHttpError(Object.assign(new Error("aborted"), { name: "TimeoutError" }), 5000, 5000),
    ).toEqual({ kind: "fail", error: "sin respuesta en 5000 ms" });
    expect(classifyHttpError(Object.assign(new Error("aborted"), { name: "AbortError" }), 800, 800)).toEqual({
      kind: "fail",
      error: "sin respuesta en 800 ms",
    });
    expect(classifyHttpError(fetchFailed("ENOTFOUND"), 5000, 3)).toEqual({
      kind: "fail",
      error: "no se encontró el nombre del destino (ENOTFOUND)",
    });
    expect(
      classifyHttpError(new TypeError("fetch failed", { cause: new Error("other side closed") }), 5000, 3),
    ).toEqual({ kind: "fail", error: "conexión fallida (other side closed)" });
    expect(classifyHttpError(Object.assign(new Error("reset"), { code: "ECONNRESET" }), 5000, 3)).toEqual({
      kind: "fail",
      error: "conexión interrumpida (ECONNRESET)",
    });
    expect(classifyHttpError(new Error("x".repeat(400)), 5000, 3)).toEqual({
      kind: "fail",
      error: `conexión fallida (${"x".repeat(400)}`.slice(0, 300),
    });
    expect(classifyHttpError("weird", 5000, 3)).toEqual({ kind: "fail", error: "error desconocido" });
  });

  it("no English reason reaches last_error (only the code in parentheses is technical)", () => {
    const outcomes = [
      classifyHttpError(fetchFailed("ECONNREFUSED"), 5000, 1),
      classifyHttpError(fetchFailed("EHOSTUNREACH"), 5000, 1),
      classifyHttpError(Object.assign(new Error("aborted"), { name: "TimeoutError" }), 5000, 1),
    ];
    for (const o of outcomes) {
      expect(o.kind).toBe("fail");
      if (o.kind === "fail") {
        expect(o.error.replace(/\s*\([^)]*\)/g, "")).not.toMatch(/timeout|failed|refused|unreach|unknown/i);
      }
    }
  });
});

describe("mapLimit", () => {
  it("keeps the input order and never exceeds the limit", async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await mapLimit([5, 1, 4, 2, 3, 0], 2, async (n) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, n * 3));
      inFlight--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30, 0]);
    expect(peak).toBe(2);
    expect(await mapLimit([], 10, (n: number) => Promise.resolve(n))).toEqual([]);
  });
});
