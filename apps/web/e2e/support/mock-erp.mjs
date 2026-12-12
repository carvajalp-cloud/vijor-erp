#!/usr/bin/env node
/**
 * Phase 13 e2e: a stand-in for `api.<apex>/leads` (ventas POST /api/v1/site/leads) so the Worker preview can be tested
 * without the ERP. It verifies X-Vijor-Signature exactly like ventas (HMAC-SHA256 over "<t>.<raw body>", 300 s) and
 * keeps the leads it accepted. Control endpoints for the specs:
 *   GET  /__leads           the accepted leads (newest last)
 *   POST /__mode {"mode"}   "up" (default) | "down" (503) | "slow" (answers after 12 s, past the Worker's 8 s timeout)
 *
 *   MOCK_ERP_PORT=18790 LEADS_HMAC_SECRET=… node e2e/support/mock-erp.mjs
 */
import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_ERP_PORT ?? 18790);
const SECRET = process.env.LEADS_HMAC_SECRET ?? "local-preview-secret-0123456789abcdef";
const leads = [];
const seen = new Set();
let mode = "up";

function verify(header, raw) {
  const m = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header ?? "");
  if (!m) return "formato";
  const t = Number(m[1]);
  if (Math.abs(Date.now() / 1000 - t) > 300) return "vencida";
  const expected = createHmac("sha256", SECRET).update(`${t}.`).update(raw).digest();
  return timingSafeEqual(Buffer.from(m[2], "hex"), expected) ? null : "no_coincide";
}

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks);
    if (req.method === "GET" && req.url === "/__leads") return send(res, 200, leads);
    if (req.method === "POST" && req.url === "/__mode") {
      mode = JSON.parse(raw.toString() || "{}").mode ?? "up";
      return send(res, 200, { mode });
    }
    if (req.method === "POST" && req.url === "/leads") {
      if (mode === "down") return send(res, 503, { status: 503, detail: "down" });
      const answer = () => {
        const bad = verify(req.headers["x-vijor-signature"], raw);
        if (bad) return send(res, 401, { status: 401, detail: "firma_invalida", reason: bad });
        const delivery = String(req.headers["x-vijor-delivery"] ?? "");
        if (seen.has(delivery)) return send(res, 200, { id: null, duplicate: true });
        seen.add(delivery);
        const envelope = JSON.parse(raw.toString("utf8"));
        const id = `mock-${leads.length + 1}`;
        leads.push({ id, delivery, ...envelope });
        return send(res, 201, { id });
      };
      if (mode === "slow") return void setTimeout(answer, 12_000);
      return answer();
    }
    send(res, 404, { status: 404 });
  });
}).listen(PORT, "0.0.0.0", () => console.log(`[mock-erp] listening on ${PORT}`));
