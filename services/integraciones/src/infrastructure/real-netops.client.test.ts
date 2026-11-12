import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { NetopsCustomer } from "../domain/customer.js";

import { RealNetopsClient } from "./real-netops.client.js";

/** CONTRACT §16: the real client against a local stub server (node:http on 127.0.0.1:0) — no Docker, no network. */
interface Seen {
  method: string;
  url: string;
  auth: string | undefined;
  key: string | undefined;
  body: string;
}
const seen: Seen[] = [];
let mode: "ok" | "503" | "400" | "slow" | "controls" | "controls-bad" = "ok";
let server: Server;
let base = "";

const TOKEN = "stub-token-0123456789";
const customer: NetopsCustomer = {
  externalId: "0192f000-0000-7000-8000-000000000001",
  name: "Ferretería Demo, S.A.",
  taxId: "155555555-2-2026 DV 33",
  status: "activo",
  services: { support: true, conecta: false },
  sites: [],
  noticeContacts: [],
  updatedAt: "2026-11-10T15:00:00.000Z",
};

function handle(req: IncomingMessage, res: ServerResponse): void {
  let body = "";
  req.on("data", (c: Buffer) => (body += c.toString("utf8")));
  req.on("end", () => {
    seen.push({ method: req.method ?? "", url: req.url ?? "", auth: req.headers.authorization, key: req.headers["idempotency-key"] as string | undefined, body });
    if (mode === "slow") {
      setTimeout(() => res.end("{}"), 1500);
      return;
    }
    if (mode === "controls") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ sources: [{ kind: "rmm", mode: "real" }], unmonitoredSites: [], controls: [{ key: "backup.cloud", active: true, real: true }] }));
      return;
    }
    if (mode === "controls-bad") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ sources: "nope" }));
      return;
    }
    res.statusCode = mode === "503" ? 503 : mode === "400" ? 400 : 200;
    res.end(mode === "400" ? '{"error":"bad"}' : "{}");
  });
}

beforeAll(async () => {
  server = createServer(handle);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const client = (timeoutMs = 1000) => new RealNetopsClient({ baseUrl: base, token: TOKEN, timeoutMs });

describe("RealNetopsClient (CONTRACT §3.3, §3.4)", () => {
  it("PUT /api/v1/integrations/customers/{id} with Bearer, Idempotency-Key and the JSON body → ok", async () => {
    mode = "ok";
    seen.length = 0;
    const r = await client().putCustomer(customer, "hash-1");
    expect(r).toEqual({ ok: true, status: 200 });
    expect(seen[0]).toMatchObject({ method: "PUT", url: `/api/v1/integrations/customers/${customer.externalId}`, auth: `Bearer ${TOKEN}`, key: "hash-1" });
    expect(JSON.parse(seen[0]?.body ?? "{}")).toEqual(customer);
  });

  it("503 → not ok with the status (transient for the push loop)", async () => {
    mode = "503";
    expect(await client().putCustomer(customer, "h")).toMatchObject({ ok: false, status: 503 });
  });

  it("400 → not ok with the status and a short error", async () => {
    mode = "400";
    const r = await client().putCustomer(customer, "h");
    expect(r).toMatchObject({ ok: false, status: 400 });
    if (!r.ok) expect(r.error).toContain("HTTP 400");
  });

  it("a slow server → timeout", async () => {
    mode = "slow";
    expect(await client(300).putCustomer(customer, "h")).toMatchObject({ ok: false, status: "timeout" });
  });

  it("a closed port → red (network)", async () => {
    const dead = new RealNetopsClient({ baseUrl: "http://127.0.0.1:9", token: TOKEN, timeoutMs: 1000 });
    expect(await dead.putCustomer(customer, "h")).toMatchObject({ ok: false, status: "red" });
    expect(await dead.getControls()).toMatchObject({ ok: false });
  });

  it("GET controls parses the monitoring.status shape; an invalid body or an error status is not ok", async () => {
    mode = "controls";
    seen.length = 0;
    const r = await client().getControls();
    expect(r).toMatchObject({ ok: true, report: { controls: [{ key: "backup.cloud", active: true, real: true }] } });
    expect(seen[0]).toMatchObject({ method: "GET", url: "/api/v1/integrations/controls", auth: `Bearer ${TOKEN}` });
    mode = "controls-bad";
    expect(await client().getControls()).toMatchObject({ ok: false });
    mode = "503";
    expect(await client().getControls()).toEqual({ ok: false, error: "HTTP 503" });
    mode = "slow";
    expect(await client(300).getControls()).toEqual({ ok: false, error: "timeout" });
  });

  it("never puts the token in an error text", async () => {
    mode = "400";
    const r = await client().putCustomer(customer, "h");
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
});
